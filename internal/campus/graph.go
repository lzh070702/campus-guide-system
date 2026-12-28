package campus

import (
	"container/heap"
	"fmt"
	"sort"
)

type Metric string

const (
	MetricDistance Metric = "distance"
	MetricBeauty   Metric = "beauty"
	MetricShade    Metric = "shade"
)

func (m Metric) Valid() bool {
	return m == MetricDistance || m == MetricBeauty || m == MetricShade
}

type RouteResult struct {
	Reachable bool   `json:"reachable"`
	Metric    Metric `json:"metric"`
	From      int    `json:"from"`
	To        int    `json:"to"`
	Nodes     []int  `json:"nodes"`
	Roads     []int  `json:"roads"`
	Distance  int    `json:"distance"`
	Beauty    int    `json:"beauty"`
	Shade     int    `json:"shade"`
	Segments  int    `json:"segments"`
}

type graphEdge struct {
	roadID   int
	to       int
	distance int
	beauty   int
	shade    int
}

type graph struct {
	nodes map[int]Node
	adj   map[int][]graphEdge
}

func buildGraph(dataset Dataset) (*graph, error) {
	result := &graph{
		nodes: make(map[int]Node, len(dataset.Nodes)),
		adj:   make(map[int][]graphEdge, len(dataset.Nodes)),
	}

	for _, node := range dataset.Nodes {
		result.nodes[node.ID] = node
	}
	for _, road := range dataset.Roads {
		if _, ok := result.nodes[road.From]; !ok {
			return nil, fmt.Errorf("道路 %d 的起点节点 %d 不存在", road.ID, road.From)
		}
		if _, ok := result.nodes[road.To]; !ok {
			return nil, fmt.Errorf("道路 %d 的终点节点 %d 不存在", road.ID, road.To)
		}
		if road.From == road.To {
			return nil, fmt.Errorf("道路 %d 不能连接同一个节点", road.ID)
		}
		if road.Distance <= 0 {
			return nil, fmt.Errorf("道路 %d 的距离必须是正整数", road.ID)
		}
		result.adj[road.From] = append(result.adj[road.From], graphEdge{
			roadID:   road.ID,
			to:       road.To,
			distance: road.Distance,
			beauty:   road.Beauty,
			shade:    road.Shade,
		})
		result.adj[road.To] = append(result.adj[road.To], graphEdge{
			roadID:   road.ID,
			to:       road.From,
			distance: road.Distance,
			beauty:   road.Beauty,
			shade:    road.Shade,
		})
	}

	for nodeID := range result.adj {
		edges := result.adj[nodeID]
		sort.Slice(edges, func(i, j int) bool {
			if edges[i].roadID == edges[j].roadID {
				return edges[i].to < edges[j].to
			}
			return edges[i].roadID < edges[j].roadID
		})
		result.adj[nodeID] = edges
	}
	return result, nil
}

func FindRoute(dataset Dataset, from, to int, metric Metric) (RouteResult, error) {
	if !metric.Valid() {
		return RouteResult{}, validationf("查询标准无效")
	}

	g, err := buildGraph(dataset)
	if err != nil {
		return RouteResult{}, err
	}
	fromNode, ok := g.nodes[from]
	if !ok {
		return RouteResult{}, notFoundf("节点", from)
	}
	if fromNode.Type != NodeTypeAttraction {
		return RouteResult{}, validationf("路径起点必须是景点")
	}
	toNode, ok := g.nodes[to]
	if !ok {
		return RouteResult{}, notFoundf("节点", to)
	}
	if toNode.Type != NodeTypeAttraction {
		return RouteResult{}, validationf("路径终点必须是景点")
	}

	if from == to {
		return RouteResult{
			Reachable: true,
			Metric:    metric,
			From:      from,
			To:        to,
			Nodes:     []int{from},
			Roads:     []int{},
		}, nil
	}

	var found foundPath
	var reachable bool
	switch metric {
	case MetricDistance:
		found, reachable = shortestPath(g, from, to)
	case MetricBeauty, MetricShade:
		found, reachable = bestSimplePath(g, from, to, metric)
	}
	if !reachable {
		return RouteResult{
			Reachable: false,
			Metric:    metric,
			From:      from,
			To:        to,
			Nodes:     []int{},
			Roads:     []int{},
		}, nil
	}

	return RouteResult{
		Reachable: true,
		Metric:    metric,
		From:      from,
		To:        to,
		Nodes:     found.nodeIDs,
		Roads:     found.roadIDs,
		Distance:  found.distance,
		Beauty:    found.beauty,
		Shade:     found.shade,
		Segments:  found.segments,
	}, nil
}

type foundPath struct {
	nodeIDs  []int
	roadIDs  []int
	distance int
	beauty   int
	shade    int
	segments int
}

type pathLabel struct {
	distance int
	segments int
	beauty   int
	shade    int
	nodes    []int
	roads    []int
	version  int
}

type labelHeapItem struct {
	node  int
	label pathLabel
}

type labelHeap []labelHeapItem

func (h labelHeap) Len() int {
	return len(h)
}

func (h labelHeap) Less(i, j int) bool {
	if cmp := comparePathLabels(h[i].label, h[j].label); cmp != 0 {
		return cmp < 0
	}
	return h[i].node < h[j].node
}

func (h labelHeap) Swap(i, j int) {
	h[i], h[j] = h[j], h[i]
}

func (h *labelHeap) Push(value any) {
	*h = append(*h, value.(labelHeapItem))
}

func (h *labelHeap) Pop() any {
	old := *h
	last := len(old) - 1
	item := old[last]
	*h = old[:last]
	return item
}

func shortestPath(g *graph, from, to int) (foundPath, bool) {
	labels := make(map[int]pathLabel, len(g.nodes))
	nextVersion := 0

	startLabel := pathLabel{
		nodes:   []int{from},
		roads:   []int{},
		version: 0,
	}
	nextVersion++
	startLabel.version = nextVersion
	labels[from] = startLabel

	queue := &labelHeap{}
	heap.Init(queue)
	heap.Push(queue, labelHeapItem{node: from, label: startLabel})

	for queue.Len() > 0 {
		item := heap.Pop(queue).(labelHeapItem)
		current, ok := labels[item.node]
		if !ok || current.version != item.label.version {
			continue
		}
		if item.node == to {
			return foundPath{
				nodeIDs:  current.nodes,
				roadIDs:  current.roads,
				distance: current.distance,
				beauty:   current.beauty,
				shade:    current.shade,
				segments: current.segments,
			}, true
		}

		for _, edge := range g.adj[item.node] {
			candidate := pathLabel{
				distance: current.distance + edge.distance,
				segments: current.segments + 1,
				beauty:   current.beauty + edge.beauty,
				shade:    current.shade + edge.shade,
				nodes:    appendCopy(current.nodes, edge.to),
				roads:    appendCopy(current.roads, edge.roadID),
			}
			previous, exists := labels[edge.to]
			if exists && comparePathLabels(candidate, previous) >= 0 {
				continue
			}
			nextVersion++
			candidate.version = nextVersion
			labels[edge.to] = candidate
			heap.Push(queue, labelHeapItem{node: edge.to, label: candidate})
		}
	}
	return foundPath{}, false
}

func appendCopy(values []int, value int) []int {
	out := make([]int, len(values)+1)
	copy(out, values)
	out[len(values)] = value
	return out
}

func comparePathLabels(a, b pathLabel) int {
	if a.distance != b.distance {
		if a.distance < b.distance {
			return -1
		}
		return 1
	}
	if a.segments != b.segments {
		if a.segments < b.segments {
			return -1
		}
		return 1
	}
	if cmp := compareIntSlices(a.nodes, b.nodes); cmp != 0 {
		return cmp
	}
	return compareIntSlices(a.roads, b.roads)
}

func compareIntSlices(a, b []int) int {
	limit := len(a)
	if len(b) < limit {
		limit = len(b)
	}
	for i := 0; i < limit; i++ {
		if a[i] == b[i] {
			continue
		}
		if a[i] < b[i] {
			return -1
		}
		return 1
	}
	switch {
	case len(a) < len(b):
		return -1
	case len(a) > len(b):
		return 1
	default:
		return 0
	}
}

func bestSimplePath(g *graph, from, to int, metric Metric) (foundPath, bool) {
	maxEdgeScore := 0
	for _, edges := range g.adj {
		for _, edge := range edges {
			if score := edgeScore(edge, metric); score > maxEdgeScore {
				maxEdgeScore = score
			}
		}
	}

	var best foundPath
	hasBest := false
	visited := map[int]bool{from: true}
	nodes := []int{from}
	roads := []int{}

	var search func(node, distance, beauty, shade, segments int)
	search = func(node, distance, beauty, shade, segments int) {
		if node == to {
			candidate := foundPath{
				nodeIDs:  append([]int(nil), nodes...),
				roadIDs:  append([]int(nil), roads...),
				distance: distance,
				beauty:   beauty,
				shade:    shade,
				segments: segments,
			}
			if !hasBest || betterFoundPath(candidate, best, metric) {
				best = candidate
				hasBest = true
			}
			return
		}

		if hasBest {
			remainingNodes := len(g.nodes) - len(visited)
			upperBound := totalForMetric(metric, beauty, shade) + maxEdgeScore*remainingNodes
			if upperBound < totalForMetric(metric, best.beauty, best.shade) {
				return
			}
		}

		for _, edge := range g.adj[node] {
			if visited[edge.to] {
				continue
			}
			visited[edge.to] = true
			nodes = append(nodes, edge.to)
			roads = append(roads, edge.roadID)
			search(
				edge.to,
				distance+edge.distance,
				beauty+edge.beauty,
				shade+edge.shade,
				segments+1,
			)
			roads = roads[:len(roads)-1]
			nodes = nodes[:len(nodes)-1]
			delete(visited, edge.to)
		}
	}

	search(from, 0, 0, 0, 0)
	return best, hasBest
}

func edgeScore(edge graphEdge, metric Metric) int {
	if metric == MetricBeauty {
		return edge.beauty
	}
	return edge.shade
}

func totalForMetric(metric Metric, beauty, shade int) int {
	if metric == MetricBeauty {
		return beauty
	}
	return shade
}

func betterFoundPath(candidate, best foundPath, metric Metric) bool {
	candidatePrimary := totalForMetric(metric, candidate.beauty, candidate.shade)
	bestPrimary := totalForMetric(metric, best.beauty, best.shade)
	if candidatePrimary != bestPrimary {
		return candidatePrimary > bestPrimary
	}
	if candidate.distance != best.distance {
		return candidate.distance < best.distance
	}
	if candidate.segments != best.segments {
		return candidate.segments < best.segments
	}
	if cmp := compareIntSlices(candidate.nodeIDs, best.nodeIDs); cmp != 0 {
		return cmp < 0
	}
	if cmp := compareIntSlices(candidate.roadIDs, best.roadIDs); cmp != 0 {
		return cmp < 0
	}
	return false
}
