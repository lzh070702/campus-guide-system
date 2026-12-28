(() => {
  "use strict";

  const SVG_NS = "http://www.w3.org/2000/svg";
  const NODE_ATTRACTION = "attraction";
  const NODE_JUNCTION = "junction";
  const METRIC_LABELS = {
    distance: "距离最短",
    beauty: "景色最美",
    shade: "绿荫最多",
  };
  const FALLBACK_MAP_WIDTH = 862;
  const FALLBACK_MAP_HEIGHT = 954;

  const $ = (id) => document.getElementById(id);

  const state = {
    nodes: [],
    roads: [],
    dataReady: false,
    mapReady: false,
    mapWidth: FALLBACK_MAP_WIDTH,
    mapHeight: FALLBACK_MAP_HEIGHT,
    editing: false,
    selectedNodeId: null,
    selectedRoadId: null,
    selectedShapeIndex: null,
    pendingTool: null,
    endpointDraft: null,
    endpointPicks: [],
    route: null,
    routeError: "",
    drag: null,
    busy: false,
    renderQueued: false,
  };

  const el = {
    mapPanel: $("mapPanel"),
    mapViewport: $("mapViewport"),
    mapCanvas: $("mapCanvas"),
    mapImage: $("mapImage"),
    mapSvg: $("mapSvg"),
    mapEmpty: $("mapEmpty"),
    mapHint: $("mapHint"),
    selectionChip: $("selectionChip"),
    editToolbar: $("editToolbar"),
    addNodeTool: $("addNodeTool"),
    addShapeTool: $("addShapeTool"),
    deleteShapeTool: $("deleteShapeTool"),
    cancelToolButton: $("cancelToolButton"),
    editModeButton: $("editModeButton"),
    modePill: $("modePill"),
    tabs: $("tabs"),
    tabButtons: Array.from(document.querySelectorAll(".tab")),
    tabPanels: Array.from(document.querySelectorAll(".tab-panel")),
    attractionSearch: $("attractionSearch"),
    attractionList: $("attractionList"),
    attractionCount: $("attractionCount"),
    addAttractionButton: $("addAttractionButton"),
    roadSearch: $("roadSearch"),
    roadList: $("roadList"),
    roadCount: $("roadCount"),
    addRoadButton: $("addRoadButton"),
    routeForm: $("routeForm"),
    routeFrom: $("routeFrom"),
    routeTo: $("routeTo"),
    routeSubmit: $("routeSubmit"),
    routeClear: $("routeClear"),
    routeError: $("routeError"),
    routeResult: $("routeResult"),
    toastContainer: $("toastContainer"),
    nodeDialog: $("nodeDialog"),
    nodeForm: $("nodeForm"),
    nodeDialogTitle: $("nodeDialogTitle"),
    nodeDialogClose: $("nodeDialogClose"),
    nodeId: $("nodeId"),
    nodeName: $("nodeName"),
    nodeCategory: $("nodeCategory"),
    nodeDescription: $("nodeDescription"),
    nodeX: $("nodeX"),
    nodeY: $("nodeY"),
    nodeError: $("nodeError"),
    nodeCancel: $("nodeCancel"),
    nodeSubmit: $("nodeSubmit"),
    roadDialog: $("roadDialog"),
    roadForm: $("roadForm"),
    roadDialogTitle: $("roadDialogTitle"),
    roadDialogClose: $("roadDialogClose"),
    roadId: $("roadId"),
    roadName: $("roadName"),
    roadFrom: $("roadFrom"),
    roadTo: $("roadTo"),
    roadPickEndpoints: $("roadPickEndpoints"),
    roadDistance: $("roadDistance"),
    roadBeauty: $("roadBeauty"),
    roadShade: $("roadShade"),
    roadShapeInfo: $("roadShapeInfo"),
    roadError: $("roadError"),
    roadCancel: $("roadCancel"),
    roadSubmit: $("roadSubmit"),
    nodeInspector: $("nodeInspector"),
    inspectorClose: $("inspectorClose"),
    inspectorTitle: $("inspectorTitle"),
    inspectorName: $("inspectorName"),
    inspectorX: $("inspectorX"),
    inspectorY: $("inspectorY"),
    inspectorSave: $("inspectorSave"),
    inspectorDelete: $("inspectorDelete"),
    inspectorError: $("inspectorError"),
  };

  let refreshSequence = 0;
  let routeEpoch = 0;
  let routeBusy = false;

  function escapeHtml(value) {
    const text = String(value ?? "");
    return text.replace(/[&<>"']/g, (character) => {
      switch (character) {
        case "&":
          return "&amp;";
        case "<":
          return "&lt;";
        case ">":
          return "&gt;";
        case '"':
          return "&quot;";
        case "'":
          return "&#39;";
        default:
          return character;
      }
    });
  }

  function clamp(value, minimum, maximum) {
    return Math.min(Math.max(value, minimum), maximum);
  }

  function roundCoordinate(value) {
    return Math.round(value * 10) / 10;
  }

  function formatCoordinate(value) {
    if (!Number.isFinite(Number(value))) {
      return "-";
    }
    return String(roundCoordinate(Number(value)));
  }

  function formatSvgNumber(value) {
    return String(Math.round(Number(value) * 100) / 100);
  }

  function readNumber(input) {
    const raw = String(input.value ?? "").trim();
    if (raw === "") {
      return NaN;
    }
    const value = Number(raw);
    return Number.isFinite(value) ? value : NaN;
  }

  function getNode(id) {
    const numericID = Number(id);
    return state.nodes.find((node) => node.id === numericID);
  }

  function getRoad(id) {
    const numericID = Number(id);
    return state.roads.find((road) => road.id === numericID);
  }

  function getAttractions() {
    return state.nodes
      .filter((node) => node.type === NODE_ATTRACTION)
      .slice()
      .sort((left, right) => left.id - right.id);
  }

  function nodeHasName(node) {
    return Boolean(node && String(node.name || "").trim());
  }

  function nodeDisplayName(node) {
    if (!node) {
      return "未知节点";
    }
    const name = String(node.name || "").trim();
    return name || `N${node.id}`;
  }

  function nodeOptionLabel(node) {
    const name = String(node.name || "").trim();
    return name ? `${name}（N${node.id}）` : `N${node.id}`;
  }

  function roadDisplayName(road) {
    const name = String(road.name || "").trim();
    return name || "未命名道路";
  }

  function incidentRoadCount(nodeID) {
    return state.roads.filter((road) => road.from === nodeID || road.to === nodeID).length;
  }

  function validateMapPoint(point) {
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) {
      return "坐标必须是有效数字";
    }
    if (point.x < 0 || point.y < 0 || point.x > state.mapWidth || point.y > state.mapHeight) {
      return "坐标必须在底图范围内";
    }
    return "";
  }

  function parseSearchDigits(text) {
    if (!/^\d+$/.test(text)) {
      return null;
    }
    const value = Number(text);
    return Number.isSafeInteger(value) ? value : null;
  }

  function parsePrefixedNumber(text, prefix) {
    if (!text.startsWith(prefix)) {
      return null;
    }
    return parseSearchDigits(text.slice(prefix.length));
  }

  function parseNodeSearchQuery(raw) {
    const query = String(raw || "").trim().toLowerCase();
    if (!query) {
      return { mode: "all" };
    }
    const nodeID = parsePrefixedNumber(query, "n");
    if (nodeID !== null) {
      return { mode: "id", id: nodeID };
    }
    const numericID = parseSearchDigits(query);
    if (numericID !== null) {
      return { mode: "id", id: numericID };
    }
    return { mode: "text", needle: query };
  }

  function parseRoadSearchQuery(raw) {
    const query = String(raw || "").trim().toLowerCase();
    if (!query) {
      return { mode: "all" };
    }
    const roadID = parsePrefixedNumber(query, "r");
    if (roadID !== null) {
      return { mode: "roadId", id: roadID };
    }
    const endpointID = parsePrefixedNumber(query, "n");
    if (endpointID !== null) {
      return { mode: "endpoint", id: endpointID };
    }
    const numericID = parseSearchDigits(query);
    if (numericID !== null) {
      return { mode: "roadId", id: numericID };
    }
    return { mode: "text", needle: query };
  }

  function emptyStateHtml(title, message) {
    return `<div class="empty-state"><strong>${escapeHtml(title)}</strong><span>${escapeHtml(message)}</span></div>`;
  }

  function showToast(message, tone = "info", duration = 3400) {
    if (!el.toastContainer) {
      return;
    }
    while (el.toastContainer.children.length >= 4) {
      el.toastContainer.firstElementChild.remove();
    }
    const toast = document.createElement("div");
    toast.className = "toast";
    if (tone === "success" || tone === "error") {
      toast.classList.add(tone);
    }
    toast.textContent = message;
    el.toastContainer.appendChild(toast);
    window.setTimeout(() => {
      toast.classList.add("leaving");
      window.setTimeout(() => toast.remove(), 220);
    }, duration);
  }

  async function apiRequest(path, { method = "GET", body } = {}) {
    const options = {
      method,
      headers: { Accept: "application/json" },
    };
    if (method === "GET") {
      options.cache = "no-store";
    }
    if (body !== undefined) {
      options.headers["Content-Type"] = "application/json";
      options.body = JSON.stringify(body);
    }

    let response;
    try {
      response = await fetch(path, options);
    } catch (error) {
      throw new Error("无法连接后端服务，请确认程序仍在运行。");
    }

    const text = await response.text();
    let payload = null;
    if (text) {
      try {
        payload = JSON.parse(text);
      } catch (error) {
        payload = null;
      }
    }
    if (!response.ok) {
      const message =
        payload && typeof payload.error === "string"
          ? payload.error
          : `请求失败（${response.status}）`;
      throw new Error(message);
    }
    return payload;
  }

  function nodeInputFromNode(node) {
    return {
      type: node.type,
      name: node.name || "",
      category: node.category || "",
      description: node.description || "",
      x: node.x,
      y: node.y,
    };
  }

  function roadInputFromRoad(road) {
    return {
      name: road.name || "",
      from: road.from,
      to: road.to,
      distance: road.distance,
      beauty: road.beauty,
      shade: road.shade,
      shape: Array.isArray(road.shape)
        ? road.shape.map((point) => ({ x: point.x, y: point.y }))
        : [],
    };
  }

  function invalidateRoute() {
    state.route = null;
    state.routeError = "";
    routeEpoch += 1;
  }

  function clearRoute({ render = true } = {}) {
    const hadRoute = state.route !== null || state.routeError !== "";
    invalidateRoute();
    if (render && hadRoute) {
      renderRouteResult();
      renderMap();
    }
  }

  function reconcileSelection() {
    if (state.selectedNodeId !== null && !getNode(state.selectedNodeId)) {
      state.selectedNodeId = null;
    }
    if (state.selectedRoadId !== null && !getRoad(state.selectedRoadId)) {
      state.selectedRoadId = null;
      state.selectedShapeIndex = null;
    }
    if (state.selectedRoadId !== null && state.selectedShapeIndex !== null) {
      const road = getRoad(state.selectedRoadId);
      const shapeLength = road && Array.isArray(road.shape) ? road.shape.length : 0;
      if (state.selectedShapeIndex < 0 || state.selectedShapeIndex >= shapeLength) {
        state.selectedShapeIndex = null;
      }
    }
    if (state.pendingTool === "add-shape" && !getRoad(state.selectedRoadId)) {
      state.pendingTool = null;
    }
    if (state.pendingTool === "pick-endpoints") {
      state.endpointPicks = state.endpointPicks.filter((nodeID) => getNode(nodeID));
    }
  }

  async function reloadData({ clearRouteAfter = false } = {}) {
    const sequence = ++refreshSequence;
    const [nodes, roads] = await Promise.all([
      apiRequest("/api/nodes"),
      apiRequest("/api/roads"),
    ]);
    if (sequence !== refreshSequence) {
      return false;
    }
    state.nodes = Array.isArray(nodes) ? nodes : [];
    state.roads = Array.isArray(roads) ? roads : [];
    if (clearRouteAfter) {
      invalidateRoute();
      el.routeError.textContent = "";
    }
    reconcileSelection();
    state.dataReady = true;
    renderAll();
    return true;
  }

  function setBusy(busy) {
    state.busy = busy;
    updateEditingUI();
    updateMapHint();
  }

  /* Data rendering */

  function renderAll() {
    renderAttractionList();
    renderRoadList();
    renderRouteSelects();
    renderRouteResult();
    renderMap();
    updateCounts();
    updateEditingUI();
    updateInspector();
    updateSelectionChip();
    updateMapHint();
    syncListSelection();
  }

  function updateCounts() {
    const attractionCount = state.nodes.filter((node) => node.type === NODE_ATTRACTION).length;
    el.attractionCount.textContent = String(attractionCount);
    el.roadCount.textContent = String(state.roads.length);
  }

  function renderAttractionList() {
    const search = parseNodeSearchQuery(el.attractionSearch.value);
    const attractions = getAttractions();
    let filtered;
    if (search.mode === "all") {
      filtered = attractions;
    } else if (search.mode === "id") {
      filtered = attractions.filter((node) => node.id === search.id);
    } else {
      filtered = attractions.filter((node) =>
        [node.name, node.category, node.description, node.type].some((value) =>
          String(value || "").toLowerCase().includes(search.needle),
        ),
      );
    }

    if (filtered.length === 0) {
      el.attractionList.innerHTML = attractions.length === 0
        ? emptyStateHtml("还没有景点", "点击上方“新增”添加第一个景点。")
        : emptyStateHtml("没有匹配的景点", "换一个名称或编号试试。");
      return;
    }

    el.attractionList.innerHTML = filtered
      .map((node) => {
        const selected = node.id === state.selectedNodeId ? " is-selected" : "";
        const category = node.category
          ? `<span class="chip brand">${escapeHtml(node.category)}</span>`
          : `<span class="chip">未分类</span>`;
        const description = node.description
          ? `<p class="item-description">${escapeHtml(node.description)}</p>`
          : "";
        return `<article class="item-card${selected}" data-node-card="${node.id}">
          <div class="item-card-head">
            <div>
              <h3 class="item-title">${escapeHtml(node.name)}</h3>
              <p class="item-subtitle">N${node.id} · (${escapeHtml(formatCoordinate(node.x))}, ${escapeHtml(formatCoordinate(node.y))})</p>
            </div>
            ${category}
          </div>
          ${description}
          <div class="item-meta">
            <span class="chip">相连道路 ${incidentRoadCount(node.id)}</span>
          </div>
          <div class="item-actions">
            <button class="button button-ghost button-xs" type="button" data-action="locate" data-node-id="${node.id}">定位</button>
            <button class="button button-ghost button-xs" type="button" data-action="edit" data-node-id="${node.id}">编辑</button>
            <button class="button button-danger-ghost button-xs" type="button" data-action="delete" data-node-id="${node.id}">删除</button>
          </div>
        </article>`;
      })
      .join("");
  }

  function renderRoadList() {
    const search = parseRoadSearchQuery(el.roadSearch.value);
    const nodesByID = new Map(state.nodes.map((node) => [node.id, node]));
    const roads = state.roads.slice().sort((left, right) => left.id - right.id);
    let filtered;
    if (search.mode === "all") {
      filtered = roads;
    } else if (search.mode === "roadId") {
      filtered = roads.filter((road) => road.id === search.id);
    } else if (search.mode === "endpoint") {
      filtered = roads.filter((road) => road.from === search.id || road.to === search.id);
    } else {
      filtered = roads.filter((road) => {
        const fromNode = nodesByID.get(road.from);
        const toNode = nodesByID.get(road.to);
        return [
          road.name,
          fromNode ? nodeDisplayName(fromNode) : "",
          toNode ? nodeDisplayName(toNode) : "",
        ].some((value) => String(value || "").toLowerCase().includes(search.needle));
      });
    }

    if (filtered.length === 0) {
      el.roadList.innerHTML = roads.length === 0
        ? emptyStateHtml("还没有道路", "至少准备两个节点后，点击“新增”创建道路。")
        : emptyStateHtml("没有匹配的道路", "可按道路名称、端点或编号搜索。");
      return;
    }

    el.roadList.innerHTML = filtered
      .map((road) => {
        const selected = road.id === state.selectedRoadId ? " is-selected" : "";
        const fromNode = nodesByID.get(road.from);
        const toNode = nodesByID.get(road.to);
        const shapeCount = Array.isArray(road.shape) ? road.shape.length : 0;
        return `<article class="item-card${selected}" data-road-card="${road.id}">
          <div class="item-card-head">
            <div>
              <h3 class="item-title">${escapeHtml(roadDisplayName(road))}</h3>
              <p class="item-subtitle">${escapeHtml(nodeDisplayName(fromNode))} ↔ ${escapeHtml(nodeDisplayName(toNode))} · R${road.id}</p>
            </div>
            <span class="chip accent">${shapeCount} 个形状点</span>
          </div>
          <div class="item-meta">
            <span class="chip">距离 ${road.distance} 米</span>
            <span class="chip">景色 ${road.beauty}</span>
            <span class="chip">绿荫 ${road.shade}</span>
          </div>
          <div class="item-actions">
            <button class="button button-ghost button-xs" type="button" data-action="locate" data-road-id="${road.id}">定位</button>
            <button class="button button-ghost button-xs" type="button" data-action="shape" data-road-id="${road.id}">形状</button>
            <button class="button button-ghost button-xs" type="button" data-action="edit" data-road-id="${road.id}">编辑</button>
            <button class="button button-danger-ghost button-xs" type="button" data-action="delete" data-road-id="${road.id}">删除</button>
          </div>
        </article>`;
      })
      .join("");
  }

  function renderRouteSelects() {
    const attractions = getAttractions();
    const previousFrom = el.routeFrom.value;
    const previousTo = el.routeTo.value;

    populateNodeSelect(el.routeFrom, attractions, "请选择起点景点", previousFrom);
    populateNodeSelect(el.routeTo, attractions, "请选择终点景点", previousTo);

    if (!attractions.some((node) => String(node.id) === el.routeFrom.value)) {
      el.routeFrom.value = "";
    }
    if (!attractions.some((node) => String(node.id) === el.routeTo.value)) {
      el.routeTo.value = "";
    }
  }

  function populateNodeSelect(select, nodes, placeholder, selectedValue) {
    select.replaceChildren();
    const placeholderOption = new Option(placeholder, "");
    select.appendChild(placeholderOption);
    for (const node of nodes) {
      select.appendChild(new Option(nodeOptionLabel(node), String(node.id)));
    }
    if (selectedValue && nodes.some((node) => String(node.id) === selectedValue)) {
      select.value = selectedValue;
    }
  }

  function syncListSelection() {
    document.querySelectorAll("[data-node-card]").forEach((card) => {
      const cardNodeID = Number(card.getAttribute("data-node-card"));
      card.classList.toggle("is-selected", cardNodeID === state.selectedNodeId);
    });
    document.querySelectorAll("[data-road-card]").forEach((card) => {
      const cardRoadID = Number(card.getAttribute("data-road-card"));
      card.classList.toggle("is-selected", cardRoadID === state.selectedRoadId);
    });
  }

  /* Map background and geometry */

  function loadBackground() {
    return new Promise((resolve) => {
      let settled = false;
      const finish = (loaded) => {
        if (settled) {
          return;
        }
        settled = true;
        if (loaded && el.mapImage.naturalWidth > 0 && el.mapImage.naturalHeight > 0) {
          state.mapWidth = el.mapImage.naturalWidth;
          state.mapHeight = el.mapImage.naturalHeight;
        } else {
          state.mapWidth = FALLBACK_MAP_WIDTH;
          state.mapHeight = FALLBACK_MAP_HEIGHT;
          el.mapCanvas.classList.add("is-fallback");
          showToast("校园底图加载失败，已使用空白画布。", "error", 5000);
        }
        el.mapSvg.setAttribute("viewBox", `0 0 ${state.mapWidth} ${state.mapHeight}`);
        el.mapSvg.setAttribute("preserveAspectRatio", "xMidYMid meet");
        state.mapReady = true;
        fitMapToViewport();
        if (state.dataReady) {
          renderMap();
        }
        resolve();
      };

      const handleLoad = () => finish(true);
      const handleError = () => finish(false);

      el.mapImage.addEventListener("load", handleLoad);
      el.mapImage.addEventListener("error", handleError);

      if (el.mapImage.complete) {
        finish(el.mapImage.naturalWidth > 0);
      }
    });
  }

  function fitMapToViewport() {
    if (!state.mapReady) {
      return;
    }
    const availableWidth = el.mapViewport.clientWidth;
    const availableHeight = el.mapViewport.clientHeight;
    if (availableWidth <= 0 || availableHeight <= 0) {
      return;
    }
    const aspectRatio = state.mapWidth / state.mapHeight;
    const fittedWidth = Math.min(availableWidth, availableHeight * aspectRatio);
    el.mapCanvas.style.width = `${Math.max(1, Math.floor(fittedWidth))}px`;
  }

  function eventToMapPoint(event) {
    const matrix = el.mapSvg.getScreenCTM();
    if (!matrix) {
      return null;
    }
    const point = el.mapSvg.createSVGPoint();
    point.x = event.clientX;
    point.y = event.clientY;
    const transformed = point.matrixTransform(matrix.inverse());
    return {
      x: clamp(transformed.x, 0, state.mapWidth),
      y: clamp(transformed.y, 0, state.mapHeight),
    };
  }

  function roadPoints(road, nodesByID) {
    const fromNode = nodesByID.get(road.from);
    const toNode = nodesByID.get(road.to);
    if (!fromNode || !toNode) {
      return [];
    }
    const points = [{ x: fromNode.x, y: fromNode.y }];
    if (Array.isArray(road.shape)) {
      for (const point of road.shape) {
        points.push({ x: Number(point.x), y: Number(point.y) });
      }
    }
    points.push({ x: toNode.x, y: toNode.y });
    return points;
  }

  function buildSmoothPath(points) {
    if (!points || points.length < 2) {
      return "";
    }
    if (points.length === 2) {
      return `M ${formatSvgNumber(points[0].x)} ${formatSvgNumber(points[0].y)} L ${formatSvgNumber(points[1].x)} ${formatSvgNumber(points[1].y)}`;
    }

    let d = `M ${formatSvgNumber(points[0].x)} ${formatSvgNumber(points[0].y)}`;
    for (let index = 0; index < points.length - 1; index += 1) {
      const p0 = points[Math.max(0, index - 1)];
      const p1 = points[index];
      const p2 = points[index + 1];
      const p3 = points[Math.min(points.length - 1, index + 2)];

      const c1x = p1.x + (p2.x - p0.x) / 6;
      const c1y = p1.y + (p2.y - p0.y) / 6;
      const c2x = p2.x - (p3.x - p1.x) / 6;
      const c2y = p2.y - (p3.y - p1.y) / 6;

      d += ` C ${formatSvgNumber(c1x)} ${formatSvgNumber(c1y)}, ${formatSvgNumber(c2x)} ${formatSvgNumber(c2y)}, ${formatSvgNumber(p2.x)} ${formatSvgNumber(p2.y)}`;
    }
    return d;
  }

  function pointToSegmentDistanceSquared(point, start, end) {
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    if (dx === 0 && dy === 0) {
      return (point.x - start.x) ** 2 + (point.y - start.y) ** 2;
    }
    const lengthSquared = dx * dx + dy * dy;
    let t = ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSquared;
    t = clamp(t, 0, 1);
    const projectedX = start.x + t * dx;
    const projectedY = start.y + t * dy;
    return (point.x - projectedX) ** 2 + (point.y - projectedY) ** 2;
  }

  function insertShapePoint(road, point, nodesByID) {
    const fullPoints = roadPoints(road, nodesByID);
    if (fullPoints.length < 2) {
      return null;
    }
    let segmentIndex = 0;
    let bestDistance = Infinity;
    for (let index = 0; index < fullPoints.length - 1; index += 1) {
      const distance = pointToSegmentDistanceSquared(point, fullPoints[index], fullPoints[index + 1]);
      if (distance < bestDistance) {
        bestDistance = distance;
        segmentIndex = index;
      }
    }
    const shape = Array.isArray(road.shape)
      ? road.shape.map((item) => ({ x: item.x, y: item.y }))
      : [];
    shape.splice(segmentIndex, 0, { x: roundCoordinate(point.x), y: roundCoordinate(point.y) });
    return { shape, index: segmentIndex };
  }

  function svgElement(tag, attributes = {}, text = null) {
    const element = document.createElementNS(SVG_NS, tag);
    for (const [key, value] of Object.entries(attributes)) {
      if (value === null || value === undefined) {
        continue;
      }
      element.setAttribute(key, String(value));
    }
    if (text !== null) {
      element.textContent = text;
    }
    return element;
  }

  function renderMap() {
    if (!state.mapReady) {
      return;
    }

    const unit = clamp(state.mapWidth / 1600, 0.7, 2.6);
    const nodesByID = new Map(state.nodes.map((node) => [node.id, node]));
    const roadsByID = new Map(state.roads.map((road) => [road.id, road]));

    const attractionRadius = 15 * unit;
    const junctionRadius = 8 * unit;
    const shapeRadius = 10 * unit;
    const roadWidth = 9 * unit;
    const roadHitWidth = 28 * unit;
    const routeWidth = 18 * unit;
    const labelSize = 28 * unit;
    const junctionLabelSize = 24 * unit;

    const svg = el.mapSvg;
    svg.replaceChildren();

    svg.appendChild(
      svgElement("rect", {
        x: 0,
        y: 0,
        width: state.mapWidth,
        height: state.mapHeight,
        class: "svg-bg-hit",
      }),
    );

    const roadLayer = svgElement("g", { class: "road-layer" });
    for (const road of state.roads) {
      const points = roadPoints(road, nodesByID);
      if (points.length < 2) {
        continue;
      }
      const pathData = buildSmoothPath(points);
      const selected = road.id === state.selectedRoadId;
      roadLayer.appendChild(
        svgElement("path", {
          d: pathData,
          class: `road-base${selected ? " is-selected" : ""}`,
          "stroke-width": roadWidth,
        }),
      );
      roadLayer.appendChild(
        svgElement("path", {
          d: pathData,
          class: "road-hit",
          "stroke-width": roadHitWidth,
          "data-road-id": road.id,
        }),
      );
    }
    svg.appendChild(roadLayer);

    if (state.route && state.route.reachable && Array.isArray(state.route.roads)) {
      const routeLayer = svgElement("g", { class: "route-layer" });
      for (const roadID of state.route.roads) {
        const road = roadsByID.get(roadID);
        if (!road) {
          continue;
        }
        const points = roadPoints(road, nodesByID);
        if (points.length < 2) {
          continue;
        }
        const pathData = buildSmoothPath(points);
        routeLayer.appendChild(
          svgElement("path", {
            d: pathData,
            class: "route-halo",
            "stroke-width": routeWidth + 7 * unit,
          }),
        );
        routeLayer.appendChild(
          svgElement("path", {
            d: pathData,
            class: "route-line",
            "stroke-width": routeWidth,
          }),
        );
      }
      svg.appendChild(routeLayer);
    }

    const selectedRoad = getRoad(state.selectedRoadId);
    if (state.editing && selectedRoad && Array.isArray(selectedRoad.shape)) {
      const shapeLayer = svgElement("g", { class: "shape-layer" });
      selectedRoad.shape.forEach((point, index) => {
        const selected = index === state.selectedShapeIndex;
        shapeLayer.appendChild(
          svgElement("circle", {
            cx: point.x,
            cy: point.y,
            r: shapeRadius,
            class: `shape-handle${selected ? " is-selected" : ""}`,
            "data-shape-index": index,
          }),
        );
      });
      svg.appendChild(shapeLayer);
    }

    const nodeLayer = svgElement("g", { class: "node-layer" });
    const pickSet = new Set(state.endpointPicks);
    const orderedNodes = state.nodes
      .slice()
      .sort((left, right) => {
        if (left.type !== right.type) {
          return left.type === NODE_JUNCTION ? -1 : 1;
        }
        return left.id - right.id;
      });

    for (const node of orderedNodes) {
      const isAttraction = node.type === NODE_ATTRACTION;
      if (!isAttraction && !state.editing && !nodeHasName(node)) {
        continue;
      }

      const classes = ["node", isAttraction ? "attraction-node" : "junction-node"];
      if (node.id === state.selectedNodeId) {
        classes.push("is-selected");
      }
      if (pickSet.has(node.id)) {
        classes.push("pick-target");
      }

      const group = svgElement("g", {
        class: classes.join(" "),
        "data-node-id": node.id,
      });
      const radius = isAttraction ? attractionRadius : junctionRadius;

      group.appendChild(
        svgElement("circle", {
          cx: node.x,
          cy: node.y,
          r: radius + 9 * unit,
          class: "node-hit",
        }),
      );
      group.appendChild(
        svgElement("circle", {
          cx: node.x,
          cy: node.y,
          r: radius,
          class: "node-dot",
        }),
      );

      if (isAttraction || nodeHasName(node)) {
        const fontSize = isAttraction ? labelSize : junctionLabelSize;
        group.appendChild(
          svgElement(
            "text",
            {
              x: node.x,
              y: node.y + radius + fontSize * 0.95,
              class: "node-label",
              "font-size": fontSize,
              "text-anchor": "middle",
            },
            nodeDisplayName(node),
          ),
        );
      }

      nodeLayer.appendChild(group);
    }
    svg.appendChild(nodeLayer);

    el.mapEmpty.hidden = !(state.dataReady && state.nodes.length === 0);
    svg.classList.toggle("is-editing", state.editing);
    svg.classList.toggle("tool-active", Boolean(state.pendingTool));
  }

  function scheduleMapRender() {
    if (state.renderQueued) {
      return;
    }
    state.renderQueued = true;
    window.requestAnimationFrame(() => {
      state.renderQueued = false;
      renderMap();
    });
  }

  /* Selection and map UI */

  function refreshMapInteraction() {
    renderMap();
    updateEditingUI();
    updateInspector();
    updateSelectionChip();
    updateMapHint();
    syncListSelection();
  }

  function selectNode(id) {
    const node = getNode(id);
    if (!node) {
      return;
    }
    state.selectedNodeId = node.id;
    state.selectedRoadId = null;
    state.selectedShapeIndex = null;
    refreshMapInteraction();
  }

  function selectRoad(id) {
    const road = getRoad(id);
    if (!road) {
      return;
    }
    state.selectedNodeId = null;
    state.selectedRoadId = road.id;
    state.selectedShapeIndex = null;
    refreshMapInteraction();
  }

  function selectShape(index) {
    const road = getRoad(state.selectedRoadId);
    if (!road || !Array.isArray(road.shape) || index < 0 || index >= road.shape.length) {
      return;
    }
    state.selectedShapeIndex = index;
    refreshMapInteraction();
  }

  function clearSelection() {
    state.selectedNodeId = null;
    state.selectedRoadId = null;
    state.selectedShapeIndex = null;
    refreshMapInteraction();
  }

  function revealSelectedCard(tabName) {
    window.requestAnimationFrame(() => {
      let card = null;
      if (tabName === "attractions" && state.selectedNodeId !== null) {
        card = document.querySelector(`[data-node-card="${state.selectedNodeId}"]`);
      } else if (tabName === "roads" && state.selectedRoadId !== null) {
        card = document.querySelector(`[data-road-card="${state.selectedRoadId}"]`);
      }
      if (card) {
        card.scrollIntoView({ block: "nearest" });
      }
    });
  }

  function updateEditingUI() {
    const editing = state.editing;
    const busy = state.busy;

    el.modePill.textContent = editing ? "编辑模式" : "查看模式";
    el.modePill.classList.toggle("is-editing", editing);
    el.editModeButton.textContent = editing ? "退出编辑" : "进入编辑";
    el.editModeButton.disabled = busy || state.pendingTool === "pick-endpoints";
    el.editToolbar.hidden = !editing;

    const toolsLocked = busy || state.pendingTool === "pick-endpoints";
    el.addNodeTool.disabled = !editing || toolsLocked;
    el.addShapeTool.disabled = !editing || toolsLocked || !state.selectedRoadId;
    el.deleteShapeTool.disabled =
      !editing ||
      busy ||
      state.selectedShapeIndex === null ||
      state.pendingTool === "pick-endpoints";
    el.cancelToolButton.hidden = !state.pendingTool;
    el.cancelToolButton.disabled = busy;

    el.addNodeTool.classList.toggle("is-active", state.pendingTool === "add-node");
    el.addShapeTool.classList.toggle("is-active", state.pendingTool === "add-shape");

    el.mapSvg.classList.toggle("is-editing", editing);
    el.mapSvg.classList.toggle("tool-active", Boolean(state.pendingTool));

    el.inspectorSave.disabled = busy;
    el.inspectorDelete.disabled = busy;
  }

  function updateInspector() {
    const node = getNode(state.selectedNodeId);
    const visible = state.editing && node && node.type === NODE_JUNCTION;
    if (!visible) {
      el.nodeInspector.hidden = true;
      return;
    }

    el.nodeInspector.hidden = false;
    el.inspectorTitle.textContent = `节点 N${node.id}`;
    el.inspectorName.value = node.name || "";
    el.inspectorX.value = formatCoordinate(node.x);
    el.inspectorY.value = formatCoordinate(node.y);
    el.inspectorX.max = String(state.mapWidth);
    el.inspectorY.max = String(state.mapHeight);
    el.inspectorError.textContent = "";
    el.inspectorSave.disabled = state.busy;
    el.inspectorDelete.disabled = state.busy;
  }

  function syncInspectorCoordinates(node) {
    if (el.nodeInspector.hidden || !node) {
      return;
    }
    el.inspectorX.value = formatCoordinate(node.x);
    el.inspectorY.value = formatCoordinate(node.y);
  }

  function updateSelectionChip() {
    let text = "";
    if (state.pendingTool === "pick-endpoints") {
      text = `已选端点 ${state.endpointPicks.length}/2`;
    } else if (state.selectedShapeIndex !== null && state.selectedRoadId !== null) {
      text = `形状点 #${state.selectedShapeIndex + 1}`;
    } else if (state.selectedRoadId !== null) {
      const road = getRoad(state.selectedRoadId);
      text = `已选 ${road ? `R${road.id}` : "道路"}`;
    } else if (state.selectedNodeId !== null) {
      const node = getNode(state.selectedNodeId);
      text = node ? `已选 ${nodeDisplayName(node)}（N${node.id}）` : "已选节点";
    }
    el.selectionChip.textContent = text;
    el.selectionChip.hidden = !text;
  }

  function updateMapHint() {
    let text = "查看模式下可查询路线；进入编辑模式后可拖动节点、调整道路形状。";
    if (!state.dataReady) {
      text = "正在加载校园数据…";
    } else if (state.busy) {
      text = "正在保存，请稍候…";
    } else if (state.pendingTool === "add-node") {
      text = "点击地图放置节点；再次点击“添加节点”或按 Esc 取消。";
    } else if (state.pendingTool === "add-shape") {
      text = "点击地图为当前道路添加形状点；按 Esc 取消。";
    } else if (state.pendingTool === "pick-endpoints") {
      text = "请在地图上依次点击起点和终点节点；按 Esc 返回道路表单。";
    } else if (state.editing && state.selectedShapeIndex !== null && state.selectedRoadId !== null) {
      text = "拖动形状点调整弧度，或点击“删除形状点”移除当前点。";
    } else if (state.editing && state.selectedRoadId !== null) {
      text = "已选中道路；点击“添加形状点”后在地图上点选，可形成弯曲道路。";
    } else if (state.editing && state.selectedNodeId !== null) {
      const node = getNode(state.selectedNodeId);
      if (node && node.type === NODE_JUNCTION) {
        text = "拖动节点调整位置，可在浮窗中修改名称、坐标或删除节点。";
      } else {
        text = "拖动景点可以调整位置；精确坐标可在右侧“景点”表单中修改。";
      }
    } else if (state.editing) {
      text = "点击道路或节点可选中；拖动节点可调整位置。";
    } else if (state.selectedRoadId !== null) {
      text = "已选中道路；进入编辑模式后可调整道路形状。";
    } else if (state.selectedNodeId !== null) {
      text = "已选中景点；进入编辑模式后可拖动位置。";
    }
    el.mapHint.textContent = text;
  }

  function startDrag(event, drag) {
    if (!state.editing || state.busy || state.drag) {
      return;
    }
    state.drag = {
      ...drag,
      startClientX: event.clientX,
      startClientY: event.clientY,
      pointerId: event.pointerId,
      moved: false,
    };
  }

  function handleMapPointerDown(event) {
    if (event.button !== 0 || !state.mapReady) {
      return;
    }
    if (state.busy) {
      return;
    }

    const target = event.target;
    const nodeEl = target.closest ? target.closest("[data-node-id]") : null;
    const shapeEl = target.closest ? target.closest("[data-shape-index]") : null;
    const roadEl = target.closest ? target.closest("[data-road-id]") : null;

    if (state.pendingTool === "add-node") {
      if (nodeEl || shapeEl) {
        showToast("请在空白位置或道路上放置节点。", "info");
        return;
      }
      const point = eventToMapPoint(event);
      if (point) {
        event.preventDefault();
        void createJunctionAt(point);
      }
      return;
    }

    if (state.pendingTool === "add-shape") {
      const point = eventToMapPoint(event);
      if (point) {
        event.preventDefault();
        void addShapePointAt(point);
      }
      return;
    }

    if (state.pendingTool === "pick-endpoints") {
      if (!nodeEl) {
        showToast("请点击一个节点。", "info");
        return;
      }
      event.preventDefault();
      chooseEndpointNode(Number(nodeEl.getAttribute("data-node-id")));
      return;
    }

    if (nodeEl) {
      const nodeID = Number(nodeEl.getAttribute("data-node-id"));
      const node = getNode(nodeID);
      selectNode(nodeID);
      if (!state.editing) {
        if (node && node.type === NODE_ATTRACTION) {
          activateTab("attractions");
          revealSelectedCard("attractions");
        }
        return;
      }
      event.preventDefault();
      startDrag(event, { type: "node", id: nodeID });
      return;
    }

    if (shapeEl && state.editing) {
      const shapeIndex = Number(shapeEl.getAttribute("data-shape-index"));
      selectShape(shapeIndex);
      event.preventDefault();
      startDrag(event, { type: "shape", index: shapeIndex });
      return;
    }

    if (roadEl) {
      selectRoad(Number(roadEl.getAttribute("data-road-id")));
      if (!state.editing) {
        activateTab("roads");
        revealSelectedCard("roads");
      }
      return;
    }

    clearSelection();
  }

  function handleWindowPointerMove(event) {
    const drag = state.drag;
    if (!drag || event.pointerId !== drag.pointerId) {
      return;
    }
    const deltaX = event.clientX - drag.startClientX;
    const deltaY = event.clientY - drag.startClientY;
    if (!drag.moved && Math.hypot(deltaX, deltaY) < 3) {
      return;
    }
    drag.moved = true;
    const point = eventToMapPoint(event);
    if (!point) {
      return;
    }
    event.preventDefault();

    if (drag.type === "node") {
      const node = getNode(drag.id);
      if (!node) {
        return;
      }
      node.x = roundCoordinate(point.x);
      node.y = roundCoordinate(point.y);
      syncInspectorCoordinates(node);
    } else if (drag.type === "shape") {
      const road = getRoad(state.selectedRoadId);
      if (!road || !Array.isArray(road.shape) || !road.shape[drag.index]) {
        return;
      }
      road.shape[drag.index] = {
        x: roundCoordinate(point.x),
        y: roundCoordinate(point.y),
      };
    }
    scheduleMapRender();
  }

  function handleWindowPointerUp(event) {
    const drag = state.drag;
    if (!drag || event.pointerId !== drag.pointerId) {
      return;
    }
    state.drag = null;
    if (drag.moved) {
      void commitDrag(drag);
    }
  }

  function handleWindowPointerCancel(event) {
    const drag = state.drag;
    if (!drag || event.pointerId !== drag.pointerId) {
      return;
    }
    state.drag = null;
    showToast("本次拖动已取消。", "info");
    void reloadData().catch((reloadError) => {
      showToast(reloadError.message, "error", 4500);
    });
  }

  async function commitDrag(drag) {
    if (state.busy) {
      return;
    }
    setBusy(true);
    try {
      if (drag.type === "node") {
        const node = getNode(drag.id);
        if (!node) {
          return;
        }
        await apiRequest(`/api/nodes/${node.id}`, {
          method: "PUT",
          body: nodeInputFromNode(node),
        });
      } else if (drag.type === "shape") {
        const road = getRoad(state.selectedRoadId);
        if (!road) {
          return;
        }
        await apiRequest(`/api/roads/${road.id}`, {
          method: "PUT",
          body: roadInputFromRoad(road),
        });
      }
      await reloadData({ clearRouteAfter: true });
    } catch (error) {
      showToast(error.message, "error", 4500);
      try {
        await reloadData({ clearRouteAfter: true });
      } catch (reloadError) {
        showToast(reloadError.message, "error", 4500);
      }
    } finally {
      setBusy(false);
    }
  }

  function setEditing(editing) {
    if (state.editing === editing) {
      return;
    }
    state.editing = editing;
    state.drag = null;
    state.selectedShapeIndex = null;
    cancelPendingTool();

    if (editing) {
      invalidateRoute();
      el.routeError.textContent = "";
    }

    renderAll();
  }

  function cancelPendingTool() {
    if (!state.pendingTool) {
      return;
    }
    state.pendingTool = null;
    state.endpointDraft = null;
    state.endpointPicks = [];
    refreshMapInteraction();
  }

  function cancelCurrentTool() {
    if (!state.pendingTool) {
      return;
    }
    const draft = state.pendingTool === "pick-endpoints" ? state.endpointDraft : null;
    cancelPendingTool();
    if (draft) {
      openRoadDialog(draft.roadId ? Number(draft.roadId) : null, draft);
    }
  }

  /* Map editing operations */

  async function createJunctionAt(point) {
    if (state.busy) {
      return;
    }
    setBusy(true);
    try {
      const node = await apiRequest("/api/nodes", {
        method: "POST",
        body: {
          type: NODE_JUNCTION,
          name: "",
          x: roundCoordinate(point.x),
          y: roundCoordinate(point.y),
        },
      });
      state.pendingTool = null;
      state.endpointDraft = null;
      state.endpointPicks = [];
      state.selectedNodeId = node.id;
      state.selectedRoadId = null;
      state.selectedShapeIndex = null;
      await reloadData({ clearRouteAfter: true });
      showToast(`节点 N${node.id} 已添加。`, "success");
    } catch (error) {
      showToast(error.message, "error", 4500);
    } finally {
      setBusy(false);
    }
  }

  async function addShapePointAt(point) {
    if (state.busy) {
      return;
    }
    const road = getRoad(state.selectedRoadId);
    if (!road) {
      showToast("请先选择一条道路。", "info");
      return;
    }
    const nodesByID = new Map(state.nodes.map((node) => [node.id, node]));
    const inserted = insertShapePoint(road, point, nodesByID);
    if (!inserted) {
      showToast("无法为该道路添加形状点。", "error");
      return;
    }

    setBusy(true);
    try {
      await apiRequest(`/api/roads/${road.id}`, {
        method: "PUT",
        body: {
          ...roadInputFromRoad(road),
          shape: inserted.shape,
        },
      });
      state.pendingTool = null;
      state.selectedShapeIndex = inserted.index;
      await reloadData({ clearRouteAfter: true });
      showToast("形状点已添加，可拖动调整。", "success");
    } catch (error) {
      showToast(error.message, "error", 4500);
    } finally {
      setBusy(false);
    }
  }

  async function deleteSelectedShapePoint() {
    if (state.busy) {
      return;
    }
    const road = getRoad(state.selectedRoadId);
    const index = state.selectedShapeIndex;
    if (!road || !Array.isArray(road.shape) || index === null || !road.shape[index]) {
      return;
    }
    if (!window.confirm("确定删除选中的形状点吗？")) {
      return;
    }
    const shape = road.shape
      .filter((_, pointIndex) => pointIndex !== index)
      .map((point) => ({ x: point.x, y: point.y }));

    setBusy(true);
    try {
      await apiRequest(`/api/roads/${road.id}`, {
        method: "PUT",
        body: {
          ...roadInputFromRoad(road),
          shape,
        },
      });
      state.selectedShapeIndex = null;
      await reloadData({ clearRouteAfter: true });
      showToast("形状点已删除。", "success");
    } catch (error) {
      showToast(error.message, "error", 4500);
    } finally {
      setBusy(false);
    }
  }

  function beginAddNodeTool() {
    if (!state.editing || state.busy) {
      return;
    }
    if (state.pendingTool === "add-node") {
      cancelPendingTool();
      return;
    }
    cancelPendingTool();
    state.pendingTool = "add-node";
    state.selectedNodeId = null;
    state.selectedRoadId = null;
    state.selectedShapeIndex = null;
    refreshMapInteraction();
  }

  function beginAddShapeTool() {
    if (!state.editing || state.busy || !getRoad(state.selectedRoadId)) {
      return;
    }
    if (state.pendingTool === "add-shape") {
      cancelPendingTool();
      return;
    }
    cancelPendingTool();
    state.pendingTool = "add-shape";
    state.selectedShapeIndex = null;
    refreshMapInteraction();
  }

  function chooseEndpointNode(nodeID) {
    if (!state.pendingTool || state.pendingTool !== "pick-endpoints") {
      return;
    }
    if (!getNode(nodeID)) {
      return;
    }
    if (state.endpointPicks.length === 0) {
      state.endpointPicks = [nodeID];
      refreshMapInteraction();
      return;
    }
    if (state.endpointPicks[0] === nodeID) {
      showToast("起点和终点不能是同一个节点。", "error");
      return;
    }

    const picks = [state.endpointPicks[0], nodeID];
    const draft = state.endpointDraft || {};
    const first = picks[0];
    const second = picks[1];
    state.pendingTool = null;
    state.endpointPicks = [];
    state.endpointDraft = null;
    refreshMapInteraction();

    openRoadDialog(draft.roadId ? Number(draft.roadId) : null, {
      ...draft,
      from: String(first),
      to: String(second),
    });
  }

  /* Node and road forms */

  function setDialogBusy(button, busy, idleLabel, busyLabel) {
    button.disabled = busy;
    button.textContent = busy ? busyLabel : idleLabel;
  }

  function openNodeDialog(nodeID = null) {
    const node = nodeID ? getNode(nodeID) : null;
    cancelPendingTool();
    el.nodeError.textContent = "";
    el.nodeForm.reset();

    if (nodeID) {
      if (!node || node.type !== NODE_ATTRACTION) {
        showToast("景点不存在。", "error");
        return;
      }
      el.nodeDialogTitle.textContent = "编辑景点";
      el.nodeId.value = String(node.id);
      el.nodeName.value = node.name || "";
      el.nodeCategory.value = node.category || "";
      el.nodeDescription.value = node.description || "";
      el.nodeX.value = formatCoordinate(node.x);
      el.nodeY.value = formatCoordinate(node.y);
    } else {
      el.nodeDialogTitle.textContent = "新增景点";
      el.nodeId.value = "";
      el.nodeX.value = formatCoordinate(state.mapWidth / 2);
      el.nodeY.value = formatCoordinate(state.mapHeight / 2);
    }

    el.nodeX.max = String(state.mapWidth);
    el.nodeY.max = String(state.mapHeight);
    el.nodeSubmit.disabled = false;
    el.nodeSubmit.textContent = "保存景点";
    el.nodeDialog.showModal();
    el.nodeName.focus();
  }

  function closeNodeDialog() {
    if (el.nodeDialog.open) {
      el.nodeDialog.close();
    }
  }

  async function handleNodeSubmit(event) {
    event.preventDefault();
    if (el.nodeSubmit.disabled) {
      return;
    }
    const name = el.nodeName.value.trim();
    const category = el.nodeCategory.value.trim();
    const description = el.nodeDescription.value.trim();
    const x = readNumber(el.nodeX);
    const y = readNumber(el.nodeY);
    const coordinateError = validateMapPoint({ x, y });

    let errorMessage = "";
    if (!name) {
      errorMessage = "请填写景点名称。";
    } else if (coordinateError) {
      errorMessage = coordinateError;
    } else if (name.length > 80) {
      errorMessage = "景点名称过长。";
    }
    if (errorMessage) {
      el.nodeError.textContent = errorMessage;
      return;
    }

    const editingID = el.nodeId.value ? Number(el.nodeId.value) : null;
    const body = {
      type: NODE_ATTRACTION,
      name,
      category,
      description,
      x,
      y,
    };
    setDialogBusy(el.nodeSubmit, true, "保存景点", "保存中…");
    el.nodeError.textContent = "";
    try {
      const saved = await apiRequest(
        editingID ? `/api/nodes/${editingID}` : "/api/nodes",
        {
          method: editingID ? "PUT" : "POST",
          body,
        },
      );
      closeNodeDialog();
      state.selectedNodeId = saved.id;
      state.selectedRoadId = null;
      state.selectedShapeIndex = null;
      await reloadData({ clearRouteAfter: true });
      showToast(editingID ? "景点已更新。" : "景点已添加。", "success");
    } catch (error) {
      el.nodeError.textContent = error.message;
      showToast(error.message, "error", 4500);
    } finally {
      setDialogBusy(el.nodeSubmit, false, "保存景点", "保存中…");
    }
  }

  function populateRoadNodeSelect(select, selectedValue = "") {
    select.replaceChildren();
    select.appendChild(new Option("请选择节点", ""));
    const nodes = state.nodes.slice().sort((left, right) => left.id - right.id);
    for (const node of nodes) {
      select.appendChild(new Option(nodeOptionLabel(node), String(node.id)));
    }
    if (selectedValue && nodes.some((node) => String(node.id) === String(selectedValue))) {
      select.value = String(selectedValue);
    } else {
      select.value = "";
    }
  }

  function openRoadDialog(roadID = null, draft = null) {
    const road = roadID ? getRoad(roadID) : null;
    cancelPendingTool();
    el.roadError.textContent = "";
    el.roadForm.reset();

    if (roadID && !road) {
      showToast("道路不存在。", "error");
      return;
    }

    populateRoadNodeSelect(el.roadFrom, draft ? draft.from : road ? road.from : "");
    populateRoadNodeSelect(el.roadTo, draft ? draft.to : road ? road.to : "");

    if (road) {
      el.roadDialogTitle.textContent = "编辑道路";
      el.roadId.value = String(road.id);
      el.roadName.value = road.name || "";
      el.roadDistance.value = String(road.distance);
      el.roadBeauty.value = String(road.beauty);
      el.roadShade.value = String(road.shade);
    } else {
      el.roadDialogTitle.textContent = "新增道路";
      el.roadId.value = "";
      el.roadName.value = draft ? draft.name || "" : "";
      el.roadDistance.value = draft && draft.distance !== "" ? draft.distance : "100";
      el.roadBeauty.value = draft && draft.beauty !== "" ? draft.beauty : "50";
      el.roadShade.value = draft && draft.shade !== "" ? draft.shade : "50";
    }

    if (draft) {
      el.roadName.value = draft.name || "";
      el.roadDistance.value = draft.distance !== undefined && draft.distance !== "" ? draft.distance : "100";
      el.roadBeauty.value = draft.beauty !== undefined && draft.beauty !== "" ? draft.beauty : "50";
      el.roadShade.value = draft.shade !== undefined && draft.shade !== "" ? draft.shade : "50";
    }

    const shapeCount = road && Array.isArray(road.shape) ? road.shape.length : 0;
    el.roadShapeInfo.textContent = `${shapeCount} 个`;
    el.roadPickEndpoints.disabled = state.nodes.length < 2;
    el.roadSubmit.disabled = false;
    el.roadSubmit.textContent = "保存道路";
    el.roadDialog.showModal();
    if (draft && (!draft.from || !draft.to)) {
      el.roadPickEndpoints.focus();
    } else {
      el.roadName.focus();
    }
  }

  function closeRoadDialog() {
    if (el.roadDialog.open) {
      el.roadDialog.close();
    }
  }

  function readRoadDraft() {
    return {
      roadId: el.roadId.value,
      name: el.roadName.value,
      from: el.roadFrom.value,
      to: el.roadTo.value,
      distance: el.roadDistance.value,
      beauty: el.roadBeauty.value,
      shade: el.roadShade.value,
    };
  }

  async function handleRoadSubmit(event) {
    event.preventDefault();
    if (el.roadSubmit.disabled) {
      return;
    }
    const editingID = el.roadId.value ? Number(el.roadId.value) : null;
    const existingRoad = editingID ? getRoad(editingID) : null;
    const from = Number(el.roadFrom.value);
    const to = Number(el.roadTo.value);
    const distance = readNumber(el.roadDistance);
    const beauty = readNumber(el.roadBeauty);
    const shade = readNumber(el.roadShade);

    let errorMessage = "";
    if (!el.roadFrom.value || !el.roadTo.value) {
      errorMessage = "请选择起点和终点节点。";
    } else if (!getNode(from) || !getNode(to)) {
      errorMessage = "道路端点不存在。";
    } else if (from === to) {
      errorMessage = "道路两端不能是同一个节点。";
    } else if (!Number.isInteger(distance) || distance <= 0) {
      errorMessage = "距离必须是大于 0 的整数。";
    } else if (!Number.isInteger(beauty) || beauty < 0 || beauty > 100) {
      errorMessage = "景色评分必须是 0～100 的整数。";
    } else if (!Number.isInteger(shade) || shade < 0 || shade > 100) {
      errorMessage = "绿荫评分必须是 0～100 的整数。";
    }
    if (errorMessage) {
      el.roadError.textContent = errorMessage;
      return;
    }

    const body = {
      name: el.roadName.value.trim(),
      from,
      to,
      distance,
      beauty,
      shade,
      shape: existingRoad && Array.isArray(existingRoad.shape)
        ? existingRoad.shape.map((point) => ({ x: point.x, y: point.y }))
        : [],
    };

    setDialogBusy(el.roadSubmit, true, "保存道路", "保存中…");
    el.roadError.textContent = "";
    try {
      const saved = await apiRequest(
        editingID ? `/api/roads/${editingID}` : "/api/roads",
        {
          method: editingID ? "PUT" : "POST",
          body,
        },
      );
      closeRoadDialog();
      state.selectedNodeId = null;
      state.selectedRoadId = saved.id;
      state.selectedShapeIndex = null;
      await reloadData({ clearRouteAfter: true });
      showToast(editingID ? "道路已更新。" : "道路已添加。", "success");
    } catch (error) {
      el.roadError.textContent = error.message;
      showToast(error.message, "error", 4500);
    } finally {
      setDialogBusy(el.roadSubmit, false, "保存道路", "保存中…");
    }
  }

  function startEndpointPicking() {
    const draft = readRoadDraft();
    closeRoadDialog();

    if (!state.editing) {
      state.editing = true;
      cancelPendingTool();
      invalidateRoute();
      el.routeError.textContent = "";
    } else {
      cancelPendingTool();
    }

    state.selectedNodeId = null;
    state.selectedRoadId = null;
    state.selectedShapeIndex = null;
    state.endpointDraft = draft;
    state.endpointPicks = [];
    state.pendingTool = "pick-endpoints";
    renderAll();
    showToast("请在地图上依次点击两个节点。", "info", 3600);
  }

  /* Route */

  function renderRouteResult() {
    if (!el.routeResult) {
      return;
    }

    if (state.routeError) {
      el.routeResult.innerHTML = `<div class="route-card is-error">
        <div class="route-card-head">
          <div>
            <p class="eyebrow">路线查询</p>
            <h3>没有找到路线</h3>
          </div>
        </div>
        <p class="route-message">${escapeHtml(state.routeError)}</p>
      </div>`;
      return;
    }

    if (!state.route) {
      el.routeResult.innerHTML = emptyStateHtml(
        "选择景点，规划路线",
        "地图会高亮显示路线；美景和绿荫查询按不重复经过节点的路线计算。",
      );
      return;
    }

    const route = state.route;
    if (!route.reachable) {
      const fromNode = getNode(route.from);
      const toNode = getNode(route.to);
      el.routeResult.innerHTML = `<div class="route-card is-error">
        <div class="route-card-head">
          <div>
            <p class="eyebrow">路线查询</p>
            <h3>两点之间暂时没有可通行路线</h3>
          </div>
        </div>
        <p class="route-message">“${escapeHtml(nodeDisplayName(fromNode))}”和“${escapeHtml(nodeDisplayName(toNode))}”之间没有连通的路径。</p>
      </div>`;
      return;
    }

    const metricLabel = METRIC_LABELS[route.metric] || "最优";
    const nodeByID = new Map(state.nodes.map((node) => [node.id, node]));
    const roadByID = new Map(state.roads.map((road) => [road.id, road]));

    const visiblePoints = (route.nodes || [])
      .map((nodeID) => nodeByID.get(nodeID))
      .filter((node) => node && (node.type === NODE_ATTRACTION || nodeHasName(node)));

    const routePath = visiblePoints.length > 0
      ? visiblePoints
          .map((node) => `<span class="chip brand">${escapeHtml(nodeDisplayName(node))}</span>`)
          .join('<span class="route-arrow">→</span>')
      : '<span class="route-message">路线已生成。</span>';

    const segments = (route.roads || [])
      .map((roadID) => roadByID.get(roadID))
      .filter(Boolean)
      .map((road, index) => `<li class="route-segment">
        <strong>第 ${index + 1} 段</strong>
        <span>R${road.id}${road.name ? ` · ${escapeHtml(road.name)}` : ""}</span>
        <span class="chip">${road.distance} 米</span>
        <span class="chip">景色 ${road.beauty}</span>
        <span class="chip">绿荫 ${road.shade}</span>
      </li>`)
      .join("");

    const startedAndEndedAtSameNode =
      Array.isArray(route.nodes) &&
      route.nodes.length === 1 &&
      Array.isArray(route.roads) &&
      route.roads.length === 0;

    const stat = (label, value, primary) => `<div class="stat${primary ? " is-primary" : ""}">
      <span>${escapeHtml(label)}</span>
      <strong>${escapeHtml(value)}</strong>
    </div>`;

    el.routeResult.innerHTML = `<div class="route-card">
      <div class="route-card-head">
        <div>
          <p class="eyebrow">路线查询</p>
          <h3>${escapeHtml(metricLabel)}路线</h3>
        </div>
        <span class="chip route">${escapeHtml(metricLabel)}</span>
      </div>
      ${startedAndEndedAtSameNode ? '<p class="route-message">起点和终点相同，无需移动，统计值为 0。</p>' : ""}
      <div class="stats-grid">
        ${stat("总距离", `${route.distance} 米`, route.metric === "distance")}
        ${stat("总景色值", String(route.beauty), route.metric === "beauty")}
        ${stat("总绿荫值", String(route.shade), route.metric === "shade")}
        ${stat("路段数", String(route.segments), false)}
      </div>
      <div>
        <p class="route-section-label">途经</p>
        <p class="route-path">${routePath}</p>
      </div>
      ${segments ? `<div>
        <p class="route-section-label">分段信息</p>
        <ol class="route-segments">${segments}</ol>
      </div>` : ""}
    </div>`;
  }

  function setRouteFormBusy(busy) {
    routeBusy = busy;
    el.routeSubmit.disabled = busy;
    el.routeClear.disabled = busy;
    el.routeFrom.disabled = busy;
    el.routeTo.disabled = busy;
    el.routeForm.querySelectorAll('input[name="metric"]').forEach((input) => {
      input.disabled = busy;
    });
    el.routeSubmit.textContent = busy ? "查询中…" : "查询路线";
  }

  function readSelectedMetric() {
    const checked = el.routeForm.querySelector('input[name="metric"]:checked');
    return checked ? checked.value : "distance";
  }

  async function handleRouteSubmit(event) {
    event.preventDefault();
    if (routeBusy) {
      return;
    }
    const from = el.routeFrom.value;
    const to = el.routeTo.value;
    const metric = readSelectedMetric();

    if (!from || !to) {
      el.routeError.textContent = "请选择起点和终点景点。";
      return;
    }

    el.routeError.textContent = "";
    state.route = null;
    state.routeError = "";
    renderRouteResult();
    renderMap();

    const epoch = routeEpoch;
    const query = new URLSearchParams({ from, to, metric });
    setRouteFormBusy(true);
    try {
      const result = await apiRequest(`/api/route?${query.toString()}`);
      if (epoch !== routeEpoch) {
        showToast("数据已更新，请重新查询路线。", "info", 3600);
        return;
      }
      state.route = result;
      state.routeError = "";
      renderRouteResult();
      renderMap();
    } catch (error) {
      if (epoch !== routeEpoch) {
        showToast("数据已更新，请重新查询路线。", "info", 3600);
        return;
      }
      state.route = null;
      state.routeError = error.message;
      renderRouteResult();
      renderMap();
    } finally {
      setRouteFormBusy(false);
    }
  }

  function handleRouteControlChange() {
    el.routeError.textContent = "";
    clearRoute();
  }

  async function deleteNode(nodeID) {
    if (state.busy) {
      return;
    }
    const node = getNode(nodeID);
    if (!node) {
      return;
    }
    const count = incidentRoadCount(node.id);
    const suffix = count > 0 ? `将同时删除 ${count} 条关联道路` : "没有关联道路";
    if (!window.confirm(`确定删除“${nodeDisplayName(node)}”吗？${suffix}。`)) {
      return;
    }

    setBusy(true);
    try {
      const result = await apiRequest(`/api/nodes/${node.id}`, { method: "DELETE" });
      invalidateRoute();
      el.routeError.textContent = "";
      state.selectedNodeId = null;
      if (state.selectedRoadId !== null) {
        state.selectedShapeIndex = null;
      }
      await reloadData({ clearRouteAfter: true });
      showToast(
        count > 0
          ? `已删除“${nodeDisplayName(node)}”及 ${result.deletedRoadIds.length} 条道路。`
          : `已删除“${nodeDisplayName(node)}”。`,
        "success",
      );
    } catch (error) {
      showToast(error.message, "error", 4500);
      try {
        await reloadData({ clearRouteAfter: true });
      } catch (reloadError) {
        showToast(reloadError.message, "error", 4500);
      }
    } finally {
      setBusy(false);
    }
  }

  async function deleteRoad(roadID) {
    if (state.busy) {
      return;
    }
    const road = getRoad(roadID);
    if (!road) {
      return;
    }
    if (!window.confirm(`确定删除道路“${roadDisplayName(road)}”（R${road.id}）吗？`)) {
      return;
    }

    setBusy(true);
    try {
      await apiRequest(`/api/roads/${road.id}`, { method: "DELETE" });
      invalidateRoute();
      el.routeError.textContent = "";
      if (state.selectedRoadId === road.id) {
        state.selectedRoadId = null;
        state.selectedShapeIndex = null;
      }
      await reloadData({ clearRouteAfter: true });
      showToast("道路已删除。", "success");
    } catch (error) {
      showToast(error.message, "error", 4500);
      try {
        await reloadData({ clearRouteAfter: true });
      } catch (reloadError) {
        showToast(reloadError.message, "error", 4500);
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleInspectorSubmit(event) {
    event.preventDefault();
    if (state.busy) {
      return;
    }
    const node = getNode(state.selectedNodeId);
    if (!node || node.type !== NODE_JUNCTION) {
      return;
    }
    const x = readNumber(el.inspectorX);
    const y = readNumber(el.inspectorY);
    const coordinateError = validateMapPoint({ x, y });
    if (coordinateError) {
      el.inspectorError.textContent = coordinateError;
      return;
    }

    setBusy(true);
    el.inspectorError.textContent = "";
    try {
      await apiRequest(`/api/nodes/${node.id}`, {
        method: "PUT",
        body: {
          type: NODE_JUNCTION,
          name: el.inspectorName.value.trim(),
          x,
          y,
        },
      });
      await reloadData({ clearRouteAfter: true });
      showToast("节点已保存。", "success");
    } catch (error) {
      el.inspectorError.textContent = error.message;
      showToast(error.message, "error", 4500);
    } finally {
      setBusy(false);
    }
  }

  async function handleInspectorDelete() {
    const node = getNode(state.selectedNodeId);
    if (!node || node.type !== NODE_JUNCTION) {
      return;
    }
    await deleteNode(node.id);
  }

  function revealMapOnSmallScreen() {
    if (window.matchMedia("(max-width: 900px)").matches) {
      el.mapPanel.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  function activateTab(tabName) {
    for (const button of el.tabButtons) {
      const active = button.dataset.tab === tabName;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-selected", active ? "true" : "false");
    }
    for (const panel of el.tabPanels) {
      const active = panel.dataset.panel === tabName;
      panel.classList.toggle("is-active", active);
      panel.hidden = !active;
    }
    if (state.pendingTool) {
      cancelPendingTool();
    }
  }

  /* Event wiring */

  function bindEvents() {
    el.editModeButton.addEventListener("click", () => setEditing(!state.editing));

    el.tabs.addEventListener("click", (event) => {
      const button = event.target.closest("button[data-tab]");
      if (!button) {
        return;
      }
      activateTab(button.dataset.tab);
    });

    el.attractionSearch.addEventListener("input", renderAttractionList);
    el.roadSearch.addEventListener("input", renderRoadList);

    el.addAttractionButton.addEventListener("click", () => openNodeDialog());
    el.addRoadButton.addEventListener("click", () => openRoadDialog());

    el.attractionList.addEventListener("click", (event) => {
      if (state.busy) {
        return;
      }
      const actionButton = event.target.closest("button[data-action]");
      if (actionButton) {
        const nodeID = Number(actionButton.getAttribute("data-node-id"));
        if (state.pendingTool) {
          cancelPendingTool();
        }
        if (actionButton.dataset.action === "locate") {
          selectNode(nodeID);
          revealMapOnSmallScreen();
        } else if (actionButton.dataset.action === "edit") {
          openNodeDialog(nodeID);
        } else if (actionButton.dataset.action === "delete") {
          void deleteNode(nodeID);
        }
        return;
      }
      const card = event.target.closest("[data-node-card]");
      if (card) {
        if (state.pendingTool) {
          cancelPendingTool();
        }
        selectNode(Number(card.getAttribute("data-node-card")));
        revealMapOnSmallScreen();
      }
    });

    el.roadList.addEventListener("click", (event) => {
      if (state.busy) {
        return;
      }
      const actionButton = event.target.closest("button[data-action]");
      if (actionButton) {
        const roadID = Number(actionButton.getAttribute("data-road-id"));
        if (state.pendingTool) {
          cancelPendingTool();
        }
        if (actionButton.dataset.action === "locate") {
          selectRoad(roadID);
          revealMapOnSmallScreen();
        } else if (actionButton.dataset.action === "shape") {
          if (!state.editing) {
            state.editing = true;
            invalidateRoute();
            el.routeError.textContent = "";
          }
          state.pendingTool = null;
          state.selectedNodeId = null;
          state.selectedRoadId = roadID;
          state.selectedShapeIndex = null;
          renderAll();
          showToast("已选中道路；点击“添加形状点”后在地图上点选。", "info", 3600);
          revealMapOnSmallScreen();
        } else if (actionButton.dataset.action === "edit") {
          openRoadDialog(roadID);
        } else if (actionButton.dataset.action === "delete") {
          void deleteRoad(roadID);
        }
        return;
      }
      const card = event.target.closest("[data-road-card]");
      if (card) {
        if (state.pendingTool) {
          cancelPendingTool();
        }
        selectRoad(Number(card.getAttribute("data-road-card")));
        revealMapOnSmallScreen();
      }
    });

    el.addNodeTool.addEventListener("click", beginAddNodeTool);
    el.addShapeTool.addEventListener("click", beginAddShapeTool);
    el.deleteShapeTool.addEventListener("click", () => void deleteSelectedShapePoint());
    el.cancelToolButton.addEventListener("click", cancelCurrentTool);

    el.mapSvg.addEventListener("pointerdown", handleMapPointerDown);
    window.addEventListener("pointermove", handleWindowPointerMove, { passive: false });
    window.addEventListener("pointerup", handleWindowPointerUp);
    window.addEventListener("pointercancel", handleWindowPointerCancel);
    window.addEventListener("resize", fitMapToViewport);
    if (typeof ResizeObserver !== "undefined") {
      const observer = new ResizeObserver(fitMapToViewport);
      observer.observe(el.mapViewport);
    }

    el.nodeForm.addEventListener("submit", handleNodeSubmit);
    el.nodeCancel.addEventListener("click", closeNodeDialog);
    el.nodeDialogClose.addEventListener("click", closeNodeDialog);
    el.nodeDialog.addEventListener("click", (event) => {
      if (event.target === el.nodeDialog) {
        closeNodeDialog();
      }
    });

    el.roadForm.addEventListener("submit", handleRoadSubmit);
    el.roadCancel.addEventListener("click", closeRoadDialog);
    el.roadDialogClose.addEventListener("click", closeRoadDialog);
    el.roadDialog.addEventListener("click", (event) => {
      if (event.target === el.roadDialog) {
        closeRoadDialog();
      }
    });
    el.roadPickEndpoints.addEventListener("click", startEndpointPicking);

    el.nodeInspector.addEventListener("submit", handleInspectorSubmit);
    el.inspectorClose.addEventListener("click", clearSelection);
    el.inspectorDelete.addEventListener("click", () => void handleInspectorDelete());

    el.routeForm.addEventListener("submit", handleRouteSubmit);
    el.routeClear.addEventListener("click", () => {
      el.routeError.textContent = "";
      clearRoute();
    });
    el.routeForm.addEventListener("change", handleRouteControlChange);

    document.addEventListener("keydown", (event) => {
      if (event.key !== "Escape" || !state.pendingTool) {
        return;
      }
      event.preventDefault();
      cancelCurrentTool();
    });
  }

  async function init() {
    bindEvents();
    await loadBackground();
    try {
      await reloadData();
    } catch (error) {
      showToast(error.message, "error", 6000);
      state.dataReady = false;
      renderRouteResult();
    }
    updateEditingUI();
    updateMapHint();
  }

  void init();
})();
