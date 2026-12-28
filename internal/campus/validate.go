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
	if input.From <= 0 || input.To <= 0 {
		return Road{}, validationf("道路端点必须是有效节点")
	}
	if input.From == input.To {
		return Road{}, validationf("道路两端不能是同一个节点")
	}
	if _, ok := nodesByID[input.From]; !ok {
		return Road{}, validationf("起点节点 %d 不存在", input.From)
	}
	if _, ok := nodesByID[input.To]; !ok {
		return Road{}, validationf("终点节点 %d 不存在", input.To)
	}
	if input.Distance <= 0 {
		return Road{}, validationf("距离必须是正整数")
	}
	if input.Beauty < 0 || input.Beauty > 100 {
		return Road{}, validationf("景色评分必须在 0～100 之间")
	}
	if input.Shade < 0 || input.Shade > 100 {
		return Road{}, validationf("绿荫评分必须在 0～100 之间")
	}

	road := Road{
		Name:     strings.TrimSpace(input.Name),
		From:     input.From,
		To:       input.To,
		Distance: input.Distance,
		Beauty:   input.Beauty,
		Shade:    input.Shade,
	}
	if len(input.Shape) > 0 {
		road.Shape = make([]Point, len(input.Shape))
		for i, point := range input.Shape {
			if err := validatePoint(point.X, point.Y); err != nil {
				return Road{}, validationf("形状点 %d：%s", i+1, err.Error())
			}
			road.Shape[i] = point
		}
	}
	return road, nil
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
	if road.Distance <= 0 {
		return fmt.Errorf("道路 %d 的距离不是正整数", road.ID)
	}
	if road.Beauty < 0 || road.Beauty > 100 {
		return fmt.Errorf("道路 %d 的景色评分超出范围", road.ID)
	}
	if road.Shade < 0 || road.Shade > 100 {
		return fmt.Errorf("道路 %d 的绿荫评分超出范围", road.ID)
	}
	for i, point := range road.Shape {
		if err := validatePoint(point.X, point.Y); err != nil {
			return fmt.Errorf("道路 %d 的形状点 %d：%s", road.ID, i+1, err.Error())
		}
	}
	return nil
}
