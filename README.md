# 这像画吗 · Is This Art?

一款适合手机竖屏的临摹派对游戏。1–16 人加入同一间画室，在 60 秒内临摹同一幅原画。每轮结束后，大家依次观看笔迹回放和相似度排名，全员确认即可再画一局。每间画室从 101 幅原画中随机抽题，抽完一遍后才会重复。

前端使用 React、TypeScript 和 Canvas，Go 服务负责房间、计时、评分和断线重连。每局开始时，浏览器只请求当前原画的 JSON 绘图指令。

## 本地启动

准备 Node.js 22.12 或更高版本和 Go 1.25 或更高版本。在项目根目录运行以下命令。

```sh
npm ci
npm run build
go run .
```

打开 [本地游戏](http://localhost:8080) 即可创建画室。同一 Wi-Fi 下联机时，用手机访问 `http://电脑的局域网IP:8080`，从这个地址创建并分享邀请链接。

开发前端时，保持 Go 服务运行，在第二个终端执行 `npm run dev`，打开 Vite 输出的地址。Vite 提供热更新，并将房间连接和原画请求代理到本机 8080 端口。

## 部署

在目标服务器或相同系统和架构的构建机上，从项目根目录构建前后端。

```sh
npm ci
npm run build
go build -o art-server .
```

将 `art-server` 和整个 `dist/` 目录放在服务器的同一目录下。题库已嵌入 Go 可执行文件。进入该目录后启动服务，生产环境可交给 systemd 等进程管理器运行，并将工作目录设为此目录。

```sh
ADDR=127.0.0.1:8080 ./art-server
```

公网访问可使用 Caddy 提供 HTTPS。将域名解析到服务器，开放 80 和 443 端口，并将下例中的域名替换为实际域名。Caddy 会将网页、原画请求和 WebSocket 连接一并转发给 Go 服务。

```caddyfile
art.example.com {
    encode zstd gzip
    reverse_proxy 127.0.0.1:8080
}
```

默认使用工作目录下的 `data/rooms.jsonl` 恢复房间。运行用户需要对 `data/` 有写权限，升级时请保留并备份该目录。也可在启动前设置 `DATABASE_URL` 连接 PostgreSQL，首次启动时服务会创建 `art_room_events` 表。两种存储方式都应运行单个游戏服务实例。
