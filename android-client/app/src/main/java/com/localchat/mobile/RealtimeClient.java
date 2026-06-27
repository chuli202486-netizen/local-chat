package com.localchat.mobile;

import org.json.JSONObject;

import java.net.URI;
import java.util.Collections;

import io.socket.client.IO;
import io.socket.client.Socket;

public class RealtimeClient {
    public interface Listener {
        void onMessage(JSONObject message);
        void onNotification(JSONObject notification);
        void onConnectionChanged(boolean connected);
    }

    private final String baseUrl;
    private final Listener listener;
    private Socket socket;

    public RealtimeClient(String baseUrl, Listener listener) {
        this.baseUrl = trimSlash(baseUrl);
        this.listener = listener;
    }

    public void connect(String token) {
        disconnect();
        try {
            IO.Options options = IO.Options.builder()
                .setAuth(Collections.singletonMap("token", token))
                .build();
            socket = IO.socket(URI.create(baseUrl), options);
            socket.on(Socket.EVENT_CONNECT, args -> listener.onConnectionChanged(true));
            socket.on(Socket.EVENT_DISCONNECT, args -> listener.onConnectionChanged(false));
            socket.on("message:new", args -> {
                if (args.length > 0 && args[0] instanceof JSONObject) {
                    listener.onMessage((JSONObject) args[0]);
                }
            });
            socket.on("notification:new", args -> {
                if (args.length > 0 && args[0] instanceof JSONObject) {
                    listener.onNotification((JSONObject) args[0]);
                }
            });
            socket.connect();
        } catch (Exception error) {
            listener.onConnectionChanged(false);
        }
    }

    public void disconnect() {
        if (socket == null) return;
        socket.off();
        socket.disconnect();
        socket.close();
        socket = null;
    }

    private String trimSlash(String value) {
        if (value.endsWith("/")) return value.substring(0, value.length() - 1);
        return value;
    }
}
