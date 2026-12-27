package com.mytranslate.mobile;

import android.util.Base64;
import org.json.JSONException;
import org.json.JSONObject;

import javax.net.ssl.HttpsURLConnection;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Iterator;
import java.util.Map;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.FutureTask;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Consumer;

/** HTTPS and cancellation live only behind the isolated service WebView bridge. */
final class ModelNetwork implements AutoCloseable {
  private static final int MAX_BYTES = 16 * 1024 * 1024;
  private final ThreadPoolExecutor workers = new ThreadPoolExecutor(
    4, 4, 0, TimeUnit.MILLISECONDS, new ArrayBlockingQueue<>(32));
  private final Map<String, Call> calls = new ConcurrentHashMap<>();
  private final Consumer<String> send;

  ModelNetwork(Consumer<String> send) {
    this.send = send;
  }

  void request(String raw) {
    final Call call;
    try {
      JSONObject request = new JSONObject(raw);
      call = new Call(request.getString("id"), request);
    } catch (JSONException invalid) {
      return; // No valid correlation ID to respond to.
    }
    if (calls.putIfAbsent(call.id, call) != null) return;
    try {
      workers.execute(call.task);
    } catch (RejectedExecutionException busy) {
      calls.remove(call.id, call);
      call.packet("error", "message", "模型请求过多，请稍后重试");
    }
  }

  void cancel(String id) {
    Call call = calls.remove(id);
    if (call == null) return;
    call.task.cancel(true);
    workers.remove(call.task);
    // A disconnect can block. Do not run it on the JS bridge or queue it
    // behind the same four reads that the user is trying to cancel.
    HttpsURLConnection active = call.connection.getAndSet(null);
    if (active != null) new Thread(active::disconnect, "cancel-model-request").start();
  }

  @Override public void close() {
    workers.shutdownNow();
    for (String id : calls.keySet()) cancel(id);
  }

  private final class Call {
    final String id;
    final FutureTask<Void> task;
    final AtomicReference<HttpsURLConnection> connection = new AtomicReference<>();

    Call(String id, JSONObject request) {
      this.id = id;
      task = new FutureTask<>(() -> {
        try {
          execute(request);
        } catch (Exception failure) {
          packet("error", "message", "无法连接模型服务，请检查网络、HTTPS 地址和手机代理设置");
        } finally {
          calls.remove(id, this);
          HttpsURLConnection active = connection.getAndSet(null);
          if (active != null) active.disconnect();
        }
        return null;
      });
    }

    void packet(String type, Object... fields) {
      if (task.isCancelled()) return;
      try {
        JSONObject packet = new JSONObject().put("id", id).put("type", type);
        for (int i = 0; i < fields.length; i += 2) packet.put((String) fields[i], fields[i + 1]);
        send.accept(packet.toString());
      } catch (JSONException invalid) {
        throw new IllegalStateException(invalid);
      }
    }

    void execute(JSONObject request) throws Exception {
      URL url = new URL(request.getString("url"));
      if (!"https".equals(url.getProtocol()) || url.getUserInfo() != null) {
        packet("error", "message", "模型地址必须使用 HTTPS");
        return;
      }
      HttpsURLConnection conn = (HttpsURLConnection) url.openConnection();
      connection.set(conn);
      if (task.isCancelled()) return;
      conn.setInstanceFollowRedirects(false);
      conn.setUseCaches(false);
      conn.setConnectTimeout(15000);
      conn.setReadTimeout(120000);
      conn.setRequestMethod("POST");
      conn.setDoOutput(true);
      JSONObject headers = request.getJSONObject("headers");
      Iterator<String> keys = headers.keys();
      while (keys.hasNext()) {
        String key = keys.next();
        conn.setRequestProperty(key, headers.getString(key));
      }
      conn.setRequestProperty("Accept-Encoding", "identity");
      byte[] body = request.getString("body").getBytes(StandardCharsets.UTF_8);
      conn.setFixedLengthStreamingMode(body.length);
      if (task.isCancelled()) return;
      try (OutputStream output = conn.getOutputStream()) {
        output.write(body);
      }
      int status = conn.getResponseCode();
      if (status >= 300 && status < 400) {
        packet("error", "message", "接口发生重定向，请直接填写最终 HTTPS 地址");
        return;
      }
      packet("headers", "status", status);
      // Only the status code of a failure is public. Never forward an error
      // body that may contain echoed keys or private source text.
      if (status >= 200 && status < 300 && status != 204 && status != 205) {
        try (InputStream input = conn.getInputStream()) {
          byte[] buffer = new byte[8192];
          int count, total = 0;
          while (!task.isCancelled() && (count = input.read(buffer)) != -1) {
            total += count;
            if (total > MAX_BYTES) {
              packet("error", "message", "响应内容过大");
              return;
            }
            packet("chunk", "data", Base64.encodeToString(buffer, 0, count, Base64.NO_WRAP));
          }
        }
      }
      packet("end");
    }
  }
}
