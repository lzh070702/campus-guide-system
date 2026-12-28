package main

import (
	"embed"
	"errors"
	"flag"
	"io/fs"
	"log"
	"net/http"
	"time"

	"campus-guide-system/internal/campus"
	"campus-guide-system/internal/httpapi"
)

//go:embed web
var webFiles embed.FS

func main() {
	address := flag.String("addr", "127.0.0.1:8080", "HTTP 监听地址")
	dataPath := flag.String("data", "data/campus.json", "JSON 数据文件路径")
	flag.Parse()

	store, err := campus.Open(*dataPath)
	if err != nil {
		log.Fatalf("启动失败：%v", err)
	}

	staticFiles, err := fs.Sub(webFiles, "web")
	if err != nil {
		log.Fatalf("加载前端资源失败：%v", err)
	}

	server := &http.Server{
		Addr:              *address,
		Handler:           httpapi.New(store, staticFiles),
		ReadHeaderTimeout: 5 * time.Second,
	}

	log.Printf("校园导游图服务已启动：http://%s", *address)
	if err := server.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Fatalf("服务运行失败：%v", err)
	}
}
