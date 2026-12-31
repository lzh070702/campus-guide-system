package campus

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
)

type Store struct {
	mu   sync.RWMutex
	path string
	data Dataset
}

func emptyDataset() Dataset {
	return Dataset{
		NextNodeID: 1,
		NextRoadID: 1,
		Nodes:      []Node{},
		Roads:      []Road{},
	}
}

func Open(path string) (*Store, error) {
	path = strings.TrimSpace(path)
	if path == "" {
		return nil, errors.New("数据文件路径不能为空")
	}

	store := &Store{path: path}
	payload, err := os.ReadFile(path)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			store.data = emptyDataset()
			return store, nil
		}
		return nil, fmt.Errorf("读取数据文件失败：%w", err)
	}

	var data Dataset
	if err := json.Unmarshal(payload, &data); err != nil {
		return nil, fmt.Errorf("解析数据文件失败：%w", err)
	}
	if err := normalizeAndCheckDataset(&data); err != nil {
		return nil, err
	}
	store.data = data
	return store, nil
}

func normalizeAndCheckDataset(data *Dataset) error {
	if data.Nodes == nil {
		data.Nodes = []Node{}
	}
	if data.Roads == nil {
		data.Roads = []Road{}
	}

	nodeIDs := make(map[int]struct{}, len(data.Nodes))
	maxNodeID := 0
	for _, node := range data.Nodes {
		if node.ID <= 0 {
			return fmt.Errorf("节点编号必须是正整数")
		}
		if _, exists := nodeIDs[node.ID]; exists {
			return fmt.Errorf("节点编号 %d 重复", node.ID)
		}
		if err := validateStoredNode(node); err != nil {
			return err
		}
		nodeIDs[node.ID] = struct{}{}
		if node.ID > maxNodeID {
			maxNodeID = node.ID
		}
	}

	roadIDs := make(map[int]struct{}, len(data.Roads))
	maxRoadID := 0
	for _, road := range data.Roads {
		if road.ID <= 0 {
			return fmt.Errorf("道路编号必须是正整数")
		}
		if _, exists := roadIDs[road.ID]; exists {
			return fmt.Errorf("道路编号 %d 重复", road.ID)
		}
		for index, segment := range road.Segments {
			if _, exists := nodeIDs[segment.From]; !exists {
				return fmt.Errorf(
					"道路 %d 的第 %d 个路段引用了不存在的起点节点 %d",
					road.ID,
					index+1,
					segment.From,
				)
			}
			if _, exists := nodeIDs[segment.To]; !exists {
				return fmt.Errorf(
					"道路 %d 的第 %d 个路段引用了不存在的终点节点 %d",
					road.ID,
					index+1,
					segment.To,
				)
			}
			if segment.From == segment.To {
				return fmt.Errorf("道路 %d 的第 %d 个路段两端不能是同一个节点", road.ID, index+1)
			}
		}
		if err := validateStoredRoad(road); err != nil {
			return err
		}
		roadIDs[road.ID] = struct{}{}
		if road.ID > maxRoadID {
			maxRoadID = road.ID
		}
	}

	if data.NextNodeID <= maxNodeID {
		data.NextNodeID = maxNodeID + 1
	}
	if data.NextRoadID <= maxRoadID {
		data.NextRoadID = maxRoadID + 1
	}
	if data.NextNodeID <= 0 {
		data.NextNodeID = 1
	}
	if data.NextRoadID <= 0 {
		data.NextRoadID = 1
	}
	return nil
}

func cloneDataset(data Dataset) Dataset {
	cloned := Dataset{
		NextNodeID: data.NextNodeID,
		NextRoadID: data.NextRoadID,
		Nodes:      make([]Node, len(data.Nodes)),
		Roads:      make([]Road, len(data.Roads)),
	}
	copy(cloned.Nodes, data.Nodes)
	for i, road := range data.Roads {
		cloned.Roads[i] = cloneRoad(road)
	}
	return cloned
}

func (s *Store) Snapshot() Dataset {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return cloneDataset(s.data)
}

func (s *Store) GetNode(id int) (Node, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	for _, node := range s.data.Nodes {
		if node.ID == id {
			return node, nil
		}
	}
	return Node{}, notFoundf("节点", id)
}

func (s *Store) GetRoad(id int) (Road, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	for _, road := range s.data.Roads {
		if road.ID == id {
			return cloneRoad(road), nil
		}
	}
	return Road{}, notFoundf("道路", id)
}

func cloneRoad(road Road) Road {
	segments := make([]RoadSegment, len(road.Segments))
	for index, segment := range road.Segments {
		segments[index] = segment
		if len(segment.Shape) > 0 {
			shape := make([]Point, len(segment.Shape))
			copy(shape, segment.Shape)
			segments[index].Shape = shape
		} else {
			segments[index].Shape = nil
		}
	}
	road.Segments = segments
	return road
}

func (s *Store) CreateNode(input NodeInput) (Node, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	node, err := normalizeNodeInput(input, input.Type)
	if err != nil {
		return Node{}, err
	}

	next := cloneDataset(s.data)
	if next.NextNodeID < 1 {
		next.NextNodeID = 1
	}
	node.ID = next.NextNodeID
	next.NextNodeID++
	next.Nodes = append(next.Nodes, node)

	if err := s.persist(next); err != nil {
		return Node{}, err
	}
	s.data = next
	return node, nil
}

func (s *Store) UpdateNode(id int, input NodeInput) (Node, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	index := findNodeIndex(s.data.Nodes, id)
	if index < 0 {
		return Node{}, notFoundf("节点", id)
	}
	current := s.data.Nodes[index]

	nodeType := input.Type
	if nodeType == "" {
		nodeType = current.Type
	}
	if nodeType != current.Type {
		return Node{}, validationf("节点类型创建后不可修改")
	}

	node, err := normalizeNodeInput(input, nodeType)
	if err != nil {
		return Node{}, err
	}
	node.ID = current.ID
	node.Type = current.Type

	next := cloneDataset(s.data)
	next.Nodes[index] = node
	if err := s.persist(next); err != nil {
		return Node{}, err
	}
	s.data = next
	return node, nil
}

func (s *Store) DeleteNode(id int) (DeleteNodeResult, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	index := findNodeIndex(s.data.Nodes, id)
	if index < 0 {
		return DeleteNodeResult{}, notFoundf("节点", id)
	}

	next := cloneDataset(s.data)
	remainingNodes := make([]Node, 0, len(next.Nodes)-1)
	remainingNodes = append(remainingNodes, next.Nodes[:index]...)
	remainingNodes = append(remainingNodes, next.Nodes[index+1:]...)
	next.Nodes = remainingNodes

	deletedRoads := make([]int, 0)
	remainingRoads := make([]Road, 0, len(next.Roads))
	for _, road := range next.Roads {
		if road.ContainsNode(id) {
			deletedRoads = append(deletedRoads, road.ID)
			continue
		}
		remainingRoads = append(remainingRoads, road)
	}
	next.Roads = remainingRoads

	if err := s.persist(next); err != nil {
		return DeleteNodeResult{}, err
	}
	s.data = next
	sort.Ints(deletedRoads)
	return DeleteNodeResult{NodeID: id, DeletedRoadIDs: deletedRoads}, nil
}

func (s *Store) CreateRoad(input RoadInput) (Road, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	road, err := normalizeRoadInput(input, nodeMap(s.data.Nodes))
	if err != nil {
		return Road{}, err
	}

	next := cloneDataset(s.data)
	if next.NextRoadID < 1 {
		next.NextRoadID = 1
	}
	road.ID = next.NextRoadID
	next.NextRoadID++
	next.Roads = append(next.Roads, road)

	if err := s.persist(next); err != nil {
		return Road{}, err
	}
	s.data = next
	return cloneRoad(road), nil
}

func (s *Store) UpdateRoad(id int, input RoadInput) (Road, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	index := findRoadIndex(s.data.Roads, id)
	if index < 0 {
		return Road{}, notFoundf("道路", id)
	}
	road, err := normalizeRoadInput(input, nodeMap(s.data.Nodes))
	if err != nil {
		return Road{}, err
	}
	road.ID = id

	next := cloneDataset(s.data)
	next.Roads[index] = road
	if err := s.persist(next); err != nil {
		return Road{}, err
	}
	s.data = next
	return cloneRoad(road), nil
}

func (s *Store) DeleteRoad(id int) (DeleteRoadResult, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	index := findRoadIndex(s.data.Roads, id)
	if index < 0 {
		return DeleteRoadResult{}, notFoundf("道路", id)
	}

	next := cloneDataset(s.data)
	next.Roads = append(next.Roads[:index], next.Roads[index+1:]...)
	if err := s.persist(next); err != nil {
		return DeleteRoadResult{}, err
	}
	s.data = next
	return DeleteRoadResult{RoadID: id}, nil
}

func nodeMap(nodes []Node) map[int]Node {
	byID := make(map[int]Node, len(nodes))
	for _, node := range nodes {
		byID[node.ID] = node
	}
	return byID
}

func findNodeIndex(nodes []Node, id int) int {
	for i := range nodes {
		if nodes[i].ID == id {
			return i
		}
	}
	return -1
}

func findRoadIndex(roads []Road, id int) int {
	for i := range roads {
		if roads[i].ID == id {
			return i
		}
	}
	return -1
}

func (s *Store) persist(data Dataset) error {
	payload, err := json.MarshalIndent(data, "", "  ")
	if err != nil {
		return fmt.Errorf("序列化数据失败：%w", err)
	}
	payload = append(payload, '\n')
	if err := writeFileAtomic(s.path, payload); err != nil {
		return err
	}
	return nil
}

func writeFileAtomic(path string, payload []byte) error {
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return fmt.Errorf("创建数据目录失败：%w", err)
	}

	tempFile, err := os.CreateTemp(dir, ".campus-*.tmp")
	if err != nil {
		return fmt.Errorf("创建临时数据文件失败：%w", err)
	}
	tempName := tempFile.Name()
	committed := false
	defer func() {
		if !committed {
			_ = os.Remove(tempName)
		}
	}()

	if _, err := tempFile.Write(payload); err != nil {
		_ = tempFile.Close()
		return fmt.Errorf("写入临时数据文件失败：%w", err)
	}
	if err := tempFile.Sync(); err != nil {
		_ = tempFile.Close()
		return fmt.Errorf("同步临时数据文件失败：%w", err)
	}
	if err := tempFile.Close(); err != nil {
		return fmt.Errorf("关闭临时数据文件失败：%w", err)
	}
	if err := os.Chmod(tempName, 0o644); err != nil {
		return fmt.Errorf("设置数据文件权限失败：%w", err)
	}
	if err := os.Rename(tempName, path); err != nil {
		return fmt.Errorf("替换数据文件失败：%w", err)
	}
	committed = true
	return nil
}
