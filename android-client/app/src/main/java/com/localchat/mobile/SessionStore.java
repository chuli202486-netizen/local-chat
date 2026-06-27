package com.localchat.mobile;

import android.content.Context;
import android.content.SharedPreferences;

public class SessionStore {
    private static final String PREFS = "local_chat_session";
    private static final String KEY_TOKEN = "token";

    private final SharedPreferences preferences;

    public SessionStore(Context context) {
        preferences = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    public String token() {
        return preferences.getString(KEY_TOKEN, "");
    }

    public void saveToken(String token) {
        preferences.edit().putString(KEY_TOKEN, token).apply();
    }

    public void clear() {
        preferences.edit().clear().apply();
    }
}
