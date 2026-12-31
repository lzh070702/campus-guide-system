package campus

import (
	"fmt"
	"math"
	"strings"
)

const (
	// BaseMapWidth and BaseMapHeight are the pixel dimensions of the embedded
	// campus map. Coordinates are validated against this drawing area.
	BaseMapWidth  = 862
	BaseMapHeight = 954
)

func validatePoint(x, y float64) error {
	if math.IsNaN(x) || math.IsNaN(y) || math.IsInf(x, 0) || math.IsInf(y, 0) {
		return validationf("坐标必须是有限数值")
	}
	if x < 0 || y < 0 {
		return validationf("坐标不能为负数")
	}
	if x > BaseMapWidth || y > BaseMapHeight {
		return validationf("坐标不能超出底图范围（%d×%d）", BaseMapWidth, BaseMapHeight)
	}
	return nil
}

func normalizeNodeInput(input NodeInput, nodeType NodeType) (Node, error) {
	if !nodeType.Valid() {
		return Node{}, validationf("节点类型无效")
	}

	node := Node{
		Type: nodeType,
		Name: strings.TrimSpace(input.Name),
		X:    input.X,
		Y:    input.Y,
	}

	if nodeType == NodeTypeAttraction {
		if node.Name == "" {
			return Node{}, validationf("景点名称不能为空")
		}
		node.Category = strings.TrimSpace(input.Category)
		node.Description = strings.TrimSpace(input.Description)
	}

	if err := validatePoint(input.X, input.Y); err != nil {
		return Node{}, err
	}
	return node, nil
}

func normalizeRoadInput(input RoadInput, nodesByID map[int]Node) (Road, error) {
	road := Road{
		Name:     strings.TrimSpace(input.Name),
		Segments: make([]RoadSegment, 0, len(input.Segments)),
	}
	if len(input.Segments) == 0 {
		return Road{}, validationf("道路至少需要一个路段")
	}
	for index, inputSegment := range input.Segments {
		segment, err := normalizeRoadSegment(inputSegment, nodesByID, index)
		if err != nil {
			return Road{}, err
		}
		road.Segments = append(road.Segments, segment)
	}
	for index := 1; index < len(road.Segments); index++ {
		if road.Segments[index-1].To != road.Segments[index].From {
			return Road{}, validationf(
				"第 %d 个路段的起点必须等于第 %d 个路段的终点",
				index+1,
				index,
			)
		}
	}
	return road, nil
}

func normalizeRoadSegment(input RoadSegment, nodesByID map[int]Node, index int) (RoadSegment, error) {
	label := fmt.Sprintf("第 %d 个路段", index+1)
	if input.From <= 0 || input.To <= 0 {
		return RoadSegment{}, validationf("%s的端点必须是有效节点", label)
	}
	if input.From == input.To {
		return RoadSegment{}, validationf("%s的两端不能是同一个节点", label)
	}
	if _, ok := nodesByID[input.From]; !ok {
		return RoadSegment{}, validationf("%s的起点节点 %d 不存在", label, input.From)
	}
	if _, ok := nodesByID[input.To]; !ok {
		return RoadSegment{}, validationf("%s的终点节点 %d 不存在", label, input.To)
	}
	if input.Distance <= 0 {
		return RoadSegment{}, validationf("%s的距离必须是正整数", label)
	}
	if input.Beauty < 0 || input.Beauty > 100 {
		return RoadSegment{}, validationf("%s的景色评分必须在 0～100 之间", label)
	}
	if input.Shade < 0 || input.Shade > 100 {
		return RoadSegment{}, validationf("%s的绿荫评分必须在 0～100 之间", label)
	}

	segment := RoadSegment{
		From:     input.From,
		To:       input.To,
		Distance: input.Distance,
		Beauty:   input.Beauty,
		Shade:    input.Shade,
	}
	if len(input.Shape) > 0 {
		segment.Shape = make([]Point, len(input.Shape))
		for i, point := range input.Shape {
			if err := validatePoint(point.X, point.Y); err != nil {
				return RoadSegment{}, validationf("%s的形状点 %d：%s", label, i+1, err.Error())
			}
			segment.Shape[i] = point
		}
	}
	return segment, nil
}

func validateStoredNode(node Node) error {
	if !node.Type.Valid() {
		return fmt.Errorf("节点 %d 的类型无效", node.ID)
	}
	if node.Name != strings.TrimSpace(node.Name) {
		return fmt.Errorf("节点 %d 的名称包含首尾空白", node.ID)
	}
	if node.Type == NodeTypeAttraction && node.Name == "" {
		return fmt.Errorf("景点节点 %d 缺少名称", node.ID)
	}
	if err := validatePoint(node.X, node.Y); err != nil {
		return fmt.Errorf("节点 %d：%s", node.ID, err.Error())
	}
	return nil
}

func validateStoredRoad(road Road) error {
	if len(road.Segments) == 0 {
		return fmt.Errorf("道路 %d 至少需要一个路段", road.ID)
	}
	if road.Name != strings.TrimSpace(road.Name) {
		return fmt.Errorf("道路 %d 的名称包含首尾空白", road.ID)
	}
	for index, segment := range road.Segments {
		if index > 0 && road.Segments[index-1].To != segment.From {
			return fmt.Errorf("道路 %d 的第 %d 个路段未与上一路段连接", road.ID, index+1)
		}
		if segment.Distance <= 0 {
			return fmt.Errorf("道路 %d 的第 %d 个路段的距离不是正整数", road.ID, index+1)
		}
		if segment.Beauty < 0 || segment.Beauty > 100 {
			return fmt.Errorf("道路 %d 的第 %d 个路段的景色评分超出范围", road.ID, index+1)
		}
		if segment.Shade < 0 || segment.Shade > 100 {
			return fmt.Errorf("道路 %d 的第 %d 个路段的绿荫评分超出范围", road.ID, index+1)
		}
		for pointIndex, point := range segment.Shape {
			if err := validatePoint(point.X, point.Y); err != nil {
				return fmt.Errorf(
					"道路 %d 的第 %d 个路段的形状点 %d：%s",
					road.ID,
					index+1,
					pointIndex+1,
					err.Error(),
				)
			}
		}
	}
	return nil
}
