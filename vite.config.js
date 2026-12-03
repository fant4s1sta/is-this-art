export default {
  server: {
    proxy: {
      "/art/": "http://localhost:8080",
      "/ws": { target: "ws://localhost:8080", ws: true },
    },
  },
};
