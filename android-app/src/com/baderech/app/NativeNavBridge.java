package com.baderech.app;

import android.app.Activity;
import android.speech.tts.TextToSpeech;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;

import java.util.Locale;

/**
 * Minimal native bridge for in-app navigation:
 * - Hebrew TextToSpeech voice guidance (he-IL)
 * - Keep screen awake (FLAG_KEEP_SCREEN_ON) while actively navigating
 */
public class NativeNavBridge implements TextToSpeech.OnInitListener {
    private final Activity activity;
    private TextToSpeech tts;
    private boolean ttsReady = false;

    public NativeNavBridge(Activity activity) {
        this.activity = activity;
        try {
            tts = new TextToSpeech(activity.getApplicationContext(), this);
        } catch (Exception ignored) {
            tts = null;
        }
    }

    @Override
    public void onInit(int status) {
        if (status == TextToSpeech.SUCCESS && tts != null) {
            int res = tts.setLanguage(new Locale("he", "IL"));
            if (res == TextToSpeech.LANG_MISSING_DATA || res == TextToSpeech.LANG_NOT_SUPPORTED) {
                // Fallback to legacy "iw" locale tag used on older Android builds
                res = tts.setLanguage(new Locale("iw", "IL"));
            }
            tts.setSpeechRate(1.02f);
            ttsReady = (res != TextToSpeech.LANG_MISSING_DATA && res != TextToSpeech.LANG_NOT_SUPPORTED);
        }
    }

    @JavascriptInterface
    public void speakHebrew(final String text) {
        if (!ttsReady || tts == null || text == null || text.trim().isEmpty()) return;
        String clipped = text.length() > 260 ? text.substring(0, 260) : text;
        activity.runOnUiThread(() -> {
            try {
                tts.speak(clipped, TextToSpeech.QUEUE_FLUSH, null, "baderech_nav");
            } catch (Exception ignored) {
            }
        });
    }

    @JavascriptInterface
    public void setKeepScreenOn(final boolean keepOn) {
        activity.runOnUiThread(() -> {
            if (keepOn) {
                activity.getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            } else {
                activity.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            }
        });
    }

    public void shutdown() {
        try {
            if (tts != null) {
                tts.stop();
                tts.shutdown();
            }
        } catch (Exception ignored) {
        }
    }
}
