import { NextRequest, NextResponse } from "next/server";

/**
 * API 代理 — 将前端 /api/proxy/xxx 请求转发到后端 localhost:8000/xxx
 * 这样只需穿透前端一个端口，外网用户的 API 请求通过 Next.js 服务端代理到本地后端
 */
export async function GET(request: NextRequest) {
  return proxyRequest(request);
}

export async function POST(request: NextRequest) {
  return proxyRequest(request);
}

export async function DELETE(request: NextRequest) {
  return proxyRequest(request);
}

export async function PUT(request: NextRequest) {
  return proxyRequest(request);
}

async function proxyRequest(request: NextRequest) {
  // 从 /api/proxy/xxx 中提取 xxx 部分
  const url = new URL(request.url);
  const path = url.pathname.replace("/api/proxy", "");
  const targetUrl = `http://127.0.0.1:8000${path}${url.search}`;

  try {
    const headers: Record<string, string> = {};
    // 逐跳头与长度/编码头不能直接透传：
    // - content-length 与转发体可能不一致，Undici 会直接抛 "fetch failed"
    // - accept-encoding 透传后响应体会被压缩，而我们只透传 content-type，前端会拿到乱码
    const HOP_BY_HOP = new Set([
      "host",
      "connection",
      "keep-alive",
      "proxy-authenticate",
      "proxy-authorization",
      "te",
      "trailer",
      "transfer-encoding",
      "upgrade",
      "content-length",
      "accept-encoding",
    ]);
    request.headers.forEach((value, key) => {
      if (!HOP_BY_HOP.has(key.toLowerCase())) {
        headers[key] = value;
      }
    });

    const fetchOptions: RequestInit = {
      method: request.method,
      headers,
      cache: "no-store",
      // SSE 长连接不设硬中断，多平台导入给足 125s，其他请求给 60s
      ...(path.startsWith("/harmony/continuation/stream")
        ? {}
        : {
            signal: AbortSignal.timeout(
              path === "/tts/speak"
                ? 7000
                : path.startsWith("/knowledge/import")
                  ? 125000
                  : 60000
            ),
          }),
    };

    if (request.method !== "GET" && request.method !== "HEAD") {
      const rawBody = await request.arrayBuffer();
      if (rawBody.byteLength > 0) {
        fetchOptions.body = rawBody;
      }
    }

    // 后端瞬时抖动（重启/GC）时重试一次，避免整页报 Backend unavailable
    let response: Response;
    try {
      response = await fetch(targetUrl, fetchOptions);
    } catch (firstError) {
      if (request.method !== "GET" && request.method !== "HEAD") {
        throw firstError;
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
      response = await fetch(targetUrl, fetchOptions);
    }
    const contentType = response.headers.get("content-type") || "";
    const ttsFallback = response.headers.get("x-tts-fallback");

    // TTS 后端不可用时统一以 204 通知前端回退浏览器语音合成，避免控制台 500 噪音
    if (path === "/tts/speak" && (response.status === 204 || response.status >= 500)) {
      return new NextResponse(null, {
        status: 204,
        headers: { "x-tts-fallback": ttsFallback || "browser" },
      });
    }

    // 204 / 304 等无响应体状态不能携带 body，否则 Undici/NextResponse 会抛错
    if (response.status === 204 || response.status === 304) {
      const emptyHeaders: Record<string, string> = {};
      if (ttsFallback) emptyHeaders["x-tts-fallback"] = ttsFallback;
      return new NextResponse(null, {
        status: response.status,
        headers: emptyHeaders,
      });
    }

    // 流式响应直接透传
    if (contentType.includes("text/plain") || contentType.includes("text/event-stream")) {
      return new NextResponse(response.body, {
        status: response.status,
        headers: {
          "content-type": contentType,
          "cache-control": "no-cache",
        },
      });
    }

    // 二进制响应（音频/图片/PPTX/Word/PDF等）用 arrayBuffer 防止数据损坏
    const isBinary =
      /audio|image|video|octet-stream|pdf|zip|font|protobuf|openxmlformats|presentationml|wordprocessingml|msword|vnd\.ms-/i.test(
        contentType
      );
    const contentDisposition = response.headers.get("content-disposition");
    if (isBinary) {
      const buffer = await response.arrayBuffer();
      const responseHeaders: Record<string, string> = { "content-type": contentType };
      const contentLength = response.headers.get("content-length");
      if (contentLength) responseHeaders["content-length"] = contentLength;
      if (contentDisposition) responseHeaders["content-disposition"] = contentDisposition;
      return new NextResponse(buffer, {
        status: response.status,
        headers: responseHeaders,
      });
    }

    const data = await response.text();
    const textHeaders: Record<string, string> = { "content-type": contentType };
    if (contentDisposition) textHeaders["content-disposition"] = contentDisposition;
    return new NextResponse(data, {
      status: response.status,
      headers: textHeaders,
    });
  } catch (error) {
    if (path === "/tts/speak") {
      return new NextResponse(null, {
        status: 204,
        headers: { "x-tts-fallback": "browser" },
      });
    }
    return NextResponse.json(
      { error: "Backend unavailable", detail: String(error) },
      { status: 502 }
    );
  }
}
