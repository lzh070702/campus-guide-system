package campus

import (
	"errors"
	"fmt"
)

type NodeType string

const (
	NodeTypeAttraction NodeType = "attraction"
	NodeTypeJunction   NodeType = "junction"
)

func (t NodeType) Valid() bool {
	return t == NodeTypeAttraction || t == NodeTypeJunction
}

type Point struct {
	X float64 `json:"x"`
	Y float64 `json:"y"`
}

type Node struct {
	ID          int      `json:"id"`
	Type        NodeType `json:"type"`
	Name        string   `json:"name"`
	Category    string   `json:"category,omitempty"`
	Description string   `json:"description,omitempty"`
	X           float64  `json:"x"`
	Y           float64  `json:"y"`
}

type Road struct {
	ID       int           `json:"id"`
	Name     string        `json:"name,omitempty"`
	Segments []RoadSegment `json:"segments"`
}

type RoadSegment struct {
	From     int     `json:"from"`
	To       int     `json:"to"`
	Distance int     `json:"distance"`
	Beauty   int     `json:"beauty"`
	Shade    int     `json:"shade"`
	Shape    []Point `json:"shape,omitempty"`
}

func (road Road) ContainsNode(nodeID int) bool {
	for _, segment := range road.Segments {
		if segment.From == nodeID || segment.To == nodeID {
			return true
		}
	}
	return false
}

type NodeInput struct {
	Type        NodeType `json:"type"`
	Name        string   `json:"name"`
	Category    string   `json:"category"`
	Description string   `json:"description"`
	X           float64  `json:"x"`
	Y           float64  `json:"y"`
}

type RoadInput struct {
	Name     string        `json:"name"`
	Segments []RoadSegment `json:"segments"`
}

type Dataset struct {
	NextNodeID int    `json:"nextNodeId"`
	NextRoadID int    `json:"nextRoadId"`
	Nodes      []Node `json:"nodes"`
	Roads      []Road `json:"roads"`
}

type DeleteNodeResult struct {
	NodeID         int   `json:"nodeId"`
	DeletedRoadIDs []int `json:"deletedRoadIds"`
}

type DeleteRoadResult struct {
	RoadID int `json:"roadId"`
}

type ValidationError struct {
	Message string
}

func (e *ValidationError) Error() string {
	return e.Message
}

func IsValidationError(err error) bool {
	var validationErr *ValidationError
	return errors.As(err, &validationErr)
}

var ErrNotFound = errors.New("记录不存在")

func notFoundf(kind string, id int) error {
	return fmt.Errorf("%w：%s %d", ErrNotFound, kind, id)
}

func validationf(format string, args ...any) error {
	return &ValidationError{Message: fmt.Sprintf(format, args...)}
}
