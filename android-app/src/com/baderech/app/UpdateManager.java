package com.baderech.app;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Secure in-app updater bound strictly to Deadchu-R/baderech.
 * Primary source: static version.json on GitHub Pages & raw.githubusercontent.com (no 60/hr API 403 limit!)
 * Fallback source: GitHub Releases API.
 * Security: HTTPS only, pinned download URL prefix, SHA-256 verification, versionCode anti-downgrade,
 * package name match, and Android OS RSA signature enforcement.
 */
public class UpdateManager {
    private static final String[] VERSION_MANIFEST_URLS = new String[]{
        "https://www.roeetal.com/baderech/version.json",
        "https://raw.githubusercontent.com/Deadchu-R/baderech/main/version.json",
    };
    private static final String LATEST_RELEASE_API = "https://api.github.com/repos/Deadchu-R/baderech/releases/latest";
    private static final String ALLOWED_DOWNLOAD_PREFIX = "https://github.com/Deadchu-R/baderech/releases/download/";
    private static final int MAX_APK_BYTES = 25 * 1024 * 1024; // 25 MB safety cap
    private static final Pattern SHA256_PATTERN = Pattern.compile("SHA-256:\\s*([a-fA-F0-9]{64})");

    private final Activity activity;
    private final WebView webView;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    private volatile String verifiedApkUrl;
    private volatile String verifiedSha256;
    private volatile String verifiedVersion;
    private volatile boolean isDownloading = false;

    public UpdateManager(Activity activity, WebView webView) {
        this.activity = activity;
        this.webView = webView;
    }

    @JavascriptInterface
    public String getAppVersion() {
        try {
            PackageInfo info = activity.getPackageManager().getPackageInfo(activity.getPackageName(), 0);
            return info.versionName != null ? info.versionName : "1.0.0";
        } catch (PackageManager.NameNotFoundException e) {
            return "1.0.0";
        }
    }

    private String fetchHttpsText(String urlStr, String acceptHeader) throws Exception {
        HttpURLConnection conn = null;
        try {
            URL currentUrl = new URL(urlStr);
            int redirects = 0;
            while (true) {
                if (!"https".equalsIgnoreCase(currentUrl.getProtocol())) {
                    throw new SecurityException("Blocked non-HTTPS URL");
                }
                conn = (HttpURLConnection) currentUrl.openConnection();
                conn.setInstanceFollowRedirects(false);
                conn.setConnectTimeout(10000);
                conn.setReadTimeout(12000);
                conn.setUseCaches(false);
                conn.setRequestProperty("Accept", acceptHeader);
                conn.setRequestProperty("Cache-Control", "no-cache");
                conn.setRequestProperty("User-Agent", "BaderechAndroid/" + getAppVersion());
                int code = conn.getResponseCode();
                if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                    if (++redirects > 4) throw new SecurityException("Too many redirects");
                    String loc = conn.getHeaderField("Location");
                    conn.disconnect();
                    if (loc == null) throw new SecurityException("Missing redirect target");
                    currentUrl = new URL(currentUrl, loc);
                    continue;
                }
                if (code != 200) {
                    throw new IllegalStateException("HTTP " + code);
                }
                break;
            }
            StringBuilder sb = new StringBuilder();
            try (BufferedReader br = new BufferedReader(new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8))) {
                String line;
                while ((line = br.readLine()) != null) {
                    sb.append(line);
                }
            }
            return sb.toString();
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private boolean isValidApkUrl(String candidate) {
        return candidate != null
            && candidate.startsWith(ALLOWED_DOWNLOAD_PREFIX)
            && candidate.toLowerCase(Locale.ROOT).endsWith(".apk");
    }

    private void handleCandidateUpdate(String latestVersion, String apkUrl, String expectedSha, String notes, long apkSize) {
        String currentVersion = getAppVersion();
        if (compareVersions(latestVersion, currentVersion) <= 0) {
            verifiedApkUrl = null;
            verifiedSha256 = null;
            verifiedVersion = null;
            emitStatus("up_to_date", "הגרסה שלך מעודכנת", currentVersion, "", 0, 0);
            return;
        }
        if (!isValidApkUrl(apkUrl)) {
            emitStatus("error", "כתובת קובץ העדכון אינה תקינה", latestVersion, "", 0, 0);
            return;
        }
        String cleanSha = expectedSha != null && expectedSha.matches("[a-fA-F0-9]{64}")
            ? expectedSha.toLowerCase(Locale.ROOT)
            : null;
        verifiedApkUrl = apkUrl;
        verifiedSha256 = cleanSha;
        verifiedVersion = latestVersion;
        emitStatus("available", "גרסה חדשה זמינה", latestVersion, notes, apkSize, 0);
    }

    @JavascriptInterface
    public void checkForUpdate() {
        new Thread(() -> {
            // 1. Primary: static version.json via GitHub Pages & raw CDN (immune to api.github.com 403 rate limit)
            for (String manifestUrl : VERSION_MANIFEST_URLS) {
                try {
                    String sep = manifestUrl.contains("?") ? "&" : "?";
                    String raw = fetchHttpsText(manifestUrl + sep + "t=" + (System.currentTimeMillis() / 60000L), "application/json");
                    JSONObject manifest = new JSONObject(raw);
                    String latestVersion = manifest.optString("version", "").trim();
                    String apkUrl = manifest.optString("apkUrl", "").trim();
                    String sha256 = manifest.optString("sha256", "").trim();
                    String notes = manifest.optString("notes", "");
                    long size = manifest.optLong("size", 0);
                    if (!latestVersion.isEmpty() && isValidApkUrl(apkUrl)) {
                        handleCandidateUpdate(latestVersion, apkUrl, sha256, notes, size);
                        return;
                    }
                } catch (Exception ignored) {
                    // Try next source
                }
            }

            // 2. Fallback: GitHub Releases REST API
            try {
                String raw = fetchHttpsText(LATEST_RELEASE_API, "application/vnd.github+json");
                JSONObject release = new JSONObject(raw);
                String tag = release.optString("tag_name", "").trim();
                String latestVersion = tag.startsWith("v") || tag.startsWith("V") ? tag.substring(1) : tag;
                String notes = release.optString("body", "");

                JSONArray assets = release.optJSONArray("assets");
                String apkUrl = null;
                long apkSize = 0;
                if (assets != null) {
                    for (int i = 0; i < assets.length(); i++) {
                        JSONObject asset = assets.getJSONObject(i);
                        String candidateUrl = asset.optString("browser_download_url", "");
                        if (isValidApkUrl(candidateUrl)) {
                            apkUrl = candidateUrl;
                            apkSize = asset.optLong("size", 0);
                            break;
                        }
                    }
                }
                String expectedHash = null;
                Matcher m = SHA256_PATTERN.matcher(notes);
                if (m.find()) {
                    expectedHash = m.group(1);
                }
                handleCandidateUpdate(latestVersion, apkUrl, expectedHash, notes, apkSize);
            } catch (Exception e) {
                String msg = e.getMessage() != null && e.getMessage().contains("403")
                    ? "הגבלת קצב זמנית בבדיקת עדכונים. נסה שוב בעוד מספר דקות."
                    : "שגיאה בחיבור לשרת העדכונים";
                emitStatus("error", msg, null, null, 0, 0);
            }
        }).start();
    }

    @JavascriptInterface
    public void downloadAndInstallUpdate() {
        if (isDownloading) return;
        final String targetUrl = verifiedApkUrl;
        final String expectedSha = verifiedSha256;
        final String targetVer = verifiedVersion;
        if (!isValidApkUrl(targetUrl)) {
            emitStatus("error", "אין עדכון זמין להתקנה", null, null, 0, 0);
            return;
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !activity.getPackageManager().canRequestPackageInstalls()) {
            emitStatus("permission_required", "אשר התקנה מאפליקציה זו כדי להמשיך", targetVer, null, 0, 0);
            mainHandler.post(() -> {
                try {
                    Intent settingsIntent = new Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + activity.getPackageName())
                    );
                    activity.startActivity(settingsIntent);
                } catch (Exception ignored) {
                }
            });
            return;
        }

        isDownloading = true;
        emitStatus("downloading", "מוריד עדכון...", targetVer, null, 0, 0);

        new Thread(() -> {
            HttpURLConnection conn = null;
            File outFile = null;
            try {
                File dir = new File(activity.getCacheDir(), "updates");
                if (!dir.exists() && !dir.mkdirs()) {
                    throw new IllegalStateException("Cannot create update dir");
                }
                outFile = new File(dir, UpdateFileProvider.UPDATE_FILE_NAME);
                if (outFile.exists()) outFile.delete();

                URL currentUrl = new URL(targetUrl);
                int redirects = 0;
                while (true) {
                    if (!"https".equalsIgnoreCase(currentUrl.getProtocol())) {
                        throw new SecurityException("Blocked non-HTTPS redirect");
                    }
                    conn = (HttpURLConnection) currentUrl.openConnection();
                    conn.setInstanceFollowRedirects(false);
                    conn.setConnectTimeout(12000);
                    conn.setReadTimeout(20000);
                    conn.setRequestProperty("User-Agent", "BaderechAndroid/" + getAppVersion());
                    int code = conn.getResponseCode();
                    if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                        if (++redirects > 5) throw new SecurityException("Too many redirects");
                        String loc = conn.getHeaderField("Location");
                        conn.disconnect();
                        if (loc == null) throw new SecurityException("Missing redirect target");
                        currentUrl = new URL(currentUrl, loc);
                        continue;
                    }
                    if (code != 200) {
                        throw new IllegalStateException("Download HTTP " + code);
                    }
                    break;
                }

                long total = conn.getContentLengthLong();
                if (total > MAX_APK_BYTES) {
                    throw new SecurityException("APK exceeds size limit");
                }

                MessageDigest digest = MessageDigest.getInstance("SHA-256");
                long downloaded = 0;
                int lastPct = -1;

                try (InputStream in = conn.getInputStream(); FileOutputStream out = new FileOutputStream(outFile)) {
                    byte[] buf = new byte[8192];
                    int n;
                    while ((n = in.read(buf)) != -1) {
                        downloaded += n;
                        if (downloaded > MAX_APK_BYTES) {
                            throw new SecurityException("APK exceeds size limit");
                        }
                        out.write(buf, 0, n);
                        digest.update(buf, 0, n);
                        if (total > 0) {
                            int pct = (int) Math.min(99, (downloaded * 100L) / total);
                            if (pct != lastPct) {
                                lastPct = pct;
                                emitStatus("downloading", "מוריד עדכון...", targetVer, null, total, pct);
                            }
                        }
                    }
                }

                String actualSha = bytesToHex(digest.digest());
                if (expectedSha != null && !expectedSha.equals(actualSha)) {
                    outFile.delete();
                    throw new SecurityException("בדיקת אבטחה (SHA-256) נכשלה — העדכון נדחה");
                }

                PackageInfo archiveInfo = activity.getPackageManager().getPackageArchiveInfo(outFile.getAbsolutePath(), 0);
                if (archiveInfo == null || !activity.getPackageName().equals(archiveInfo.packageName)) {
                    outFile.delete();
                    throw new SecurityException("קובץ ההתקנה אינו תואם לאפליקציה");
                }
                PackageInfo currentInfo = activity.getPackageManager().getPackageInfo(activity.getPackageName(), 0);
                long archiveCode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                    ? archiveInfo.getLongVersionCode() : archiveInfo.versionCode;
                long currentCode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                    ? currentInfo.getLongVersionCode() : currentInfo.versionCode;
                if (archiveCode <= currentCode) {
                    outFile.delete();
                    throw new SecurityException("לא ניתן להתקין גרסה ישנה יותר");
                }

                emitStatus("installing", "פותח התקנת עדכון...", targetVer, null, downloaded, 100);
                mainHandler.post(() -> {
                    try {
                        Intent install = new Intent(Intent.ACTION_VIEW);
                        install.setDataAndType(UpdateFileProvider.UPDATE_URI, "application/vnd.android.package-archive");
                        install.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                        activity.startActivity(install);
                    } catch (Exception ex) {
                        emitStatus("error", "לא ניתן לפתוח את מתקין האפליקציות", targetVer, null, 0, 0);
                    }
                });
            } catch (Exception e) {
                if (outFile != null && outFile.exists()) outFile.delete();
                String msg = e.getMessage() != null && e.getMessage().contains("SHA-256")
                    ? e.getMessage()
                    : "ההורדה נכשלה. נסה שוב.";
                emitStatus("error", msg, targetVer, null, 0, 0);
            } finally {
                if (conn != null) conn.disconnect();
                isDownloading = false;
            }
        }).start();
    }

    private void emitStatus(String state, String message, String version, String notes, long size, int progress) {
        try {
            JSONObject obj = new JSONObject();
            obj.put("state", state);
            obj.put("message", message != null ? message : "");
            obj.put("version", version != null ? version : "");
            obj.put("notes", notes != null ? notes : "");
            obj.put("size", size);
            obj.put("progress", progress);
            final String js = "window.BaderechUpdate && window.BaderechUpdate.onStatus(" + obj.toString() + ");";
            mainHandler.post(() -> webView.evaluateJavascript(js, null));
        } catch (Exception ignored) {
        }
    }

    private static String bytesToHex(byte[] bytes) {
        StringBuilder sb = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) {
            sb.append(String.format(Locale.ROOT, "%02x", b));
        }
        return sb.toString();
    }

    private static int compareVersions(String a, String b) {
        String[] pa = a.split("\\.");
        String[] pb = b.split("\\.");
        int len = Math.max(pa.length, pb.length);
        for (int i = 0; i < len; i++) {
            int va = i < pa.length ? safeParseInt(pa[i]) : 0;
            int vb = i < pb.length ? safeParseInt(pb[i]) : 0;
            if (va != vb) return Integer.compare(va, vb);
        }
        return 0;
    }

    private static int safeParseInt(String s) {
        try {
            return Integer.parseInt(s.replaceAll("[^0-9]", ""));
        } catch (Exception e) {
            return 0;
        }
    }
}
