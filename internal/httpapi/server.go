package httpapi

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log"
	"net/http"
	"net/url"
	"sort"
	"strconv"
	"strings"

	"campus-guide-system/internal/campus"
)

const maxRequestBodyBytes = 1 << 20

type handler struct {
	store *campus.Store
}

func New(store *campus.Store, staticFS fs.FS) http.Handler {
	if store == nil {
		panic("httpapi.New: store is nil")
	}

	h := &handler{store: store}
	mux := http.NewServeMux()

	mux.HandleFunc("GET /api/nodes", h.listNodes)
	mux.HandleFunc("POST /api/nodes", h.createNode)
	mux.HandleFunc("GET /api/nodes/{id}", h.getNode)
	mux.HandleFunc("PUT /api/nodes/{id}", h.updateNode)
	mux.HandleFunc("DELETE /api/nodes/{id}", h.deleteNode)

	mux.HandleFunc("GET /api/roads", h.listRoads)
	mux.HandleFunc("POST /api/roads", h.createRoad)
	mux.HandleFunc("GET /api/roads/{id}", h.getRoad)
	mux.HandleFunc("PUT /api/roads/{id}", h.updateRoad)
	mux.HandleFunc("DELETE /api/roads/{id}", h.deleteRoad)

	mux.HandleFunc("GET /api/route", h.route)

	if staticFS != nil {
		mux.Handle("GET /", http.FileServer(http.FS(staticFS)))
	}
	return mux
}

func (h *handler) listNodes(w http.ResponseWriter, r *http.Request) {
	query := r.URL.Query()
	typeFilter := strings.TrimSpace(query.Get("type"))
	if typeFilter != "" && !campus.NodeType(typeFilter).Valid() {
		writeAPIError(w, http.StatusBadRequest, "节点类型筛选无效")
		return
	}
	needle := strings.ToLower(strings.TrimSpace(query.Get("q")))
	nodeID, hasNodeID := 0, false
	if needle != "" {
		nodeID, hasNodeID = parseNodeIDQuery(needle)
	}

	snapshot := h.store.Snapshot()
	nodes := make([]campus.Node, 0, len(snapshot.Nodes))
	for _, node := range snapshot.Nodes {
		if typeFilter != "" && string(node.Type) != typeFilter {
			continue
		}
		if hasNodeID {
			if node.ID != nodeID {
				continue
			}
		} else if needle != "" && !nodeMatches(node, needle) {
			continue
		}
		nodes = append(nodes, node)
	}
	sort.Slice(nodes, func(i, j int) bool {
		return nodes[i].ID < nodes[j].ID
	})
	writeJSON(w, http.StatusOK, nodes)
}

func (h *handler) getNode(w http.ResponseWriter, r *http.Request) {
	id, err := parsePathID(r)
	if err != nil {
		writeAPIError(w, http.StatusBadRequest, err.Error())
		return
	}
	node, err := h.store.GetNode(id)
	if err != nil {
		h.writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, node)
}

func (h *handler) createNode(w http.ResponseWriter, r *http.Request) {
	var input campus.NodeInput
	if err := decodeJSON(w, r, &input); err != nil {
		writeAPIError(w, http.StatusBadRequest, err.Error())
		return
	}
	node, err := h.store.CreateNode(input)
	if err != nil {
		h.writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, node)
}

func (h *handler) updateNode(w http.ResponseWriter, r *http.Request) {
	id, err := parsePathID(r)
	if err != nil {
		writeAPIError(w, http.StatusBadRequest, err.Error())
		return
	}
	var input campus.NodeInput
	if err := decodeJSON(w, r, &input); err != nil {
		writeAPIError(w, http.StatusBadRequest, err.Error())
		return
	}
	node, err := h.store.UpdateNode(id, input)
	if err != nil {
		h.writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, node)
}

func (h *handler) deleteNode(w http.ResponseWriter, r *http.Request) {
	id, err := parsePathID(r)
	if err != nil {
		writeAPIError(w, http.StatusBadRequest, err.Error())
		return
	}
	result, err := h.store.DeleteNode(id)
	if err != nil {
		h.writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, result)
}

func (h *handler) listRoads(w http.ResponseWriter, r *http.Request) {
	query := r.URL.Query()
	needle := strings.ToLower(strings.TrimSpace(query.Get("q")))
	roadID, hasRoadID := 0, false
	endpointID, hasEndpointID := 0, false
	if needle != "" {
		roadID, hasRoadID = parseRoadIDQuery(needle)
		endpointID, hasEndpointID = parsePrefixedNumber(needle, "n")
	}

	from, err := optionalPositiveInt(query, "from")
	if err != nil {
		writeAPIError(w, http.StatusBadRequest, err.Error())
		return
	}
	to, err := optionalPositiveInt(query, "to")
	if err != nil {
		writeAPIError(w, http.StatusBadRequest, err.Error())
		return
	}
	if from > 0 && to > 0 && from == to {
		writeAPIError(w, http.StatusBadRequest, "起点和终点不能相同")
		return
	}

	snapshot := h.store.Snapshot()
	nodesByID := make(map[int]campus.Node, len(snapshot.Nodes))
	for _, node := range snapshot.Nodes {
		nodesByID[node.ID] = node
	}

	roads := make([]campus.Road, 0, len(snapshot.Roads))
	for _, road := range snapshot.Roads {
		if from > 0 && !road.ContainsNode(from) {
			continue
		}
		if to > 0 && !road.ContainsNode(to) {
			continue
		}
		if hasRoadID {
			if road.ID != roadID {
				continue
			}
		} else if hasEndpointID {
			if !road.ContainsNode(endpointID) {
				continue
			}
		} else if needle != "" && !roadMatches(road, nodesByID, needle) {
			continue
		}
		roads = append(roads, road)
	}
	sort.Slice(roads, func(i, j int) bool {
		return roads[i].ID < roads[j].ID
	})
	writeJSON(w, http.StatusOK, roads)
}

func (h *handler) getRoad(w http.ResponseWriter, r *http.Request) {
	id, err := parsePathID(r)
	if err != nil {
		writeAPIError(w, http.StatusBadRequest, err.Error())
		return
	}
	road, err := h.store.GetRoad(id)
	if err != nil {
		h.writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, road)
}

func (h *handler) createRoad(w http.ResponseWriter, r *http.Request) {
	var input campus.RoadInput
	if err := decodeJSON(w, r, &input); err != nil {
		writeAPIError(w, http.StatusBadRequest, err.Error())
		return
	}
	road, err := h.store.CreateRoad(input)
	if err != nil {
		h.writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, road)
}

func (h *handler) updateRoad(w http.ResponseWriter, r *http.Request) {
	id, err := parsePathID(r)
	if err != nil {
		writeAPIError(w, http.StatusBadRequest, err.Error())
		return
	}
	var input campus.RoadInput
	if err := decodeJSON(w, r, &input); err != nil {
		writeAPIError(w, http.StatusBadRequest, err.Error())
		return
	}
	road, err := h.store.UpdateRoad(id, input)
	if err != nil {
		h.writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, road)
}

func (h *handler) deleteRoad(w http.ResponseWriter, r *http.Request) {
	id, err := parsePathID(r)
	if err != nil {
		writeAPIError(w, http.StatusBadRequest, err.Error())
		return
	}
	result, err := h.store.DeleteRoad(id)
	if err != nil {
		h.writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, result)
}

func (h *handler) route(w http.ResponseWriter, r *http.Request) {
	query := r.URL.Query()
	from, err := requiredPositiveInt(query, "from")
	if err != nil {
		writeAPIError(w, http.StatusBadRequest, err.Error())
		return
	}
	to, err := requiredPositiveInt(query, "to")
	if err != nil {
		writeAPIError(w, http.StatusBadRequest, err.Error())
		return
	}
	metric := campus.Metric(strings.TrimSpace(query.Get("metric")))
	if !metric.Valid() {
		writeAPIError(w, http.StatusBadRequest, "metric 必须是 distance、beauty 或 shade")
		return
	}

	result, err := campus.FindRoute(h.store.Snapshot(), from, to, metric)
	if err != nil {
		h.writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, result)
}

func nodeMatches(node campus.Node, needle string) bool {
	candidates := []string{
		node.Name,
		node.Category,
		node.Description,
		string(node.Type),
	}
	for _, candidate := range candidates {
		if strings.Contains(strings.ToLower(candidate), needle) {
			return true
		}
	}
	return false
}

func roadMatches(road campus.Road, nodesByID map[int]campus.Node, needle string) bool {
	candidates := []string{road.Name}
	for _, segment := range road.Segments {
		if node, ok := nodesByID[segment.From]; ok {
			candidates = append(candidates, node.Name)
		}
		if node, ok := nodesByID[segment.To]; ok {
			candidates = append(candidates, node.Name)
		}
	}
	for _, candidate := range candidates {
		if strings.Contains(strings.ToLower(candidate), needle) {
			return true
		}
	}
	return false
}

func parseNodeIDQuery(query string) (int, bool) {
	if value, ok := parsePrefixedNumber(query, "n"); ok {
		return value, true
	}
	return parseDigits(query)
}

func parseRoadIDQuery(query string) (int, bool) {
	if value, ok := parsePrefixedNumber(query, "r"); ok {
		return value, true
	}
	return parseDigits(query)
}

func parsePrefixedNumber(query, prefix string) (int, bool) {
	if !strings.HasPrefix(query, prefix) {
		return 0, false
	}
	return parseDigits(query[len(prefix):])
}

func parseDigits(text string) (int, bool) {
	if text == "" {
		return 0, false
	}
	for _, character := range text {
		if character < '0' || character > '9' {
			return 0, false
		}
	}
	value, err := strconv.Atoi(text)
	if err != nil {
		return 0, false
	}
	return value, true
}

func optionalPositiveInt(query url.Values, key string) (int, error) {
	raw := strings.TrimSpace(query.Get(key))
	if raw == "" {
		return 0, nil
	}
	value, err := strconv.Atoi(raw)
	if err != nil || value <= 0 {
		return 0, fmt.Errorf("%s 必须是正整数", key)
	}
	return value, nil
}

func requiredPositiveInt(query url.Values, key string) (int, error) {
	value, err := optionalPositiveInt(query, key)
	if err != nil {
		return 0, err
	}
	if value == 0 {
		return 0, fmt.Errorf("缺少参数 %s", key)
	}
	return value, nil
}

func parsePathID(r *http.Request) (int, error) {
	raw := strings.TrimSpace(r.PathValue("id"))
	value, err := strconv.Atoi(raw)
	if err != nil || value <= 0 {
		return 0, fmt.Errorf("编号必须是正整数")
	}
	return value, nil
}

func decodeJSON(w http.ResponseWriter, r *http.Request, destination any) error {
	r.Body = http.MaxBytesReader(w, r.Body, maxRequestBodyBytes)
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(destination); err != nil {
		if errors.Is(err, io.EOF) {
			return fmt.Errorf("请求体不能为空")
		}
		return fmt.Errorf("请求格式无效：%w", err)
	}
	if err := decoder.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		return fmt.Errorf("请求体只能包含一个 JSON 对象")
	}
	return nil
}

func writeJSON(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	if err := json.NewEncoder(w).Encode(value); err != nil {
		log.Printf("写入 JSON 响应失败：%v", err)
	}
}

func writeAPIError(w http.ResponseWriter, status int, message string) {
	writeJSON(w, status, map[string]string{"error": message})
}

func (h *handler) writeStoreError(w http.ResponseWriter, err error) {
	switch {
	case campus.IsValidationError(err):
		writeAPIError(w, http.StatusBadRequest, err.Error())
	case errors.Is(err, campus.ErrNotFound):
		writeAPIError(w, http.StatusNotFound, err.Error())
	default:
		log.Printf("处理请求失败：%v", err)
		writeAPIError(w, http.StatusInternalServerError, "服务器内部错误")
	}
}
