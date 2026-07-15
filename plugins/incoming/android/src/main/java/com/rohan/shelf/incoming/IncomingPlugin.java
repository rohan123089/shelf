package com.rohan.shelf.incoming;

import android.app.Activity;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;
import android.webkit.MimeTypeMap;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;

/**
 * Receives ACTION_VIEW (open an HTML file) and ACTION_SEND (share into Shelf)
 * from other Android apps. JS reads the payload once via consume() or the
 * "incoming" listener, then routes it to a tool or the share picker.
 */
@CapacitorPlugin(name = "Incoming")
public class IncomingPlugin extends Plugin {

    /** Same extra Homescreen uses — do not treat as incoming content. */
    private static final String EXTRA_HOME_PATH = "shelf_home_path";

    private static final int MAX_BYTES = 2 * 1024 * 1024;

    private JSObject pending = null;

    @Override
    public void load() {
        Activity a = getActivity();
        if (a != null) {
            stashFromIntent(a.getIntent());
        }
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        if (intent == null) return;
        getActivity().setIntent(intent);
        if (isHomeShortcut(intent)) return;
        JSObject payload = parseIntent(intent);
        if (payload == null) return;
        pending = payload;
        notifyListeners("incoming", payload);
    }

    /** Cold start: return the first pending payload once. */
    @PluginMethod
    public void consume(PluginCall call) {
        JSObject ret = pending != null ? pending : new JSObject();
        pending = null;
        call.resolve(ret);
    }

    private boolean isHomeShortcut(Intent intent) {
        String path = intent.getStringExtra(EXTRA_HOME_PATH);
        return path != null && !path.isEmpty();
    }

    private void stashFromIntent(Intent intent) {
        if (intent == null || isHomeShortcut(intent)) return;
        JSObject payload = parseIntent(intent);
        if (payload != null) pending = payload;
    }

    private JSObject parseIntent(Intent intent) {
        String action = intent.getAction();
        if (Intent.ACTION_VIEW.equals(action)) {
            return parseView(intent);
        }
        if (Intent.ACTION_SEND.equals(action)) {
            return parseSend(intent);
        }
        return null;
    }

    private JSObject parseView(Intent intent) {
        Uri uri = intent.getData();
        if (uri == null) return null;
        ReadResult rr = readUri(uri, "text/html");
        if (rr == null || rr.text == null || rr.text.isEmpty()) return null;
        String name = rr.name;
        if (name == null || name.isEmpty()) name = "opened.html";
        if (!name.toLowerCase().endsWith(".html")) name = name + ".html";

        JSObject out = new JSObject();
        out.put("kind", "html");
        out.put("name", name);
        out.put("mime", rr.mime != null ? rr.mime : "text/html");
        out.put("text", rr.text);
        return out;
    }

    private JSObject parseSend(Intent intent) {
        String text = intent.getStringExtra(Intent.EXTRA_TEXT);
        String subject = intent.getStringExtra(Intent.EXTRA_SUBJECT);
        Uri stream = intent.getParcelableExtra(Intent.EXTRA_STREAM);

        if (stream != null) {
            String hintMime = intent.getType();
            ReadResult rr = readUri(stream, hintMime);
            if (rr == null) return null;

            String mime = rr.mime != null ? rr.mime : (hintMime != null ? hintMime : "*/*");
            String name = rr.name != null ? rr.name : "shared";

            if (isHtml(mime, name, rr.text)) {
                JSObject out = new JSObject();
                out.put("kind", "html");
                out.put("name", name.toLowerCase().endsWith(".html") ? name : name + ".html");
                out.put("mime", "text/html");
                out.put("text", rr.text);
                return out;
            }

            if (isBackupJson(mime, name, rr.text)) {
                JSObject out = new JSObject();
                out.put("kind", "backup");
                out.put("name", name);
                out.put("mime", mime);
                out.put("text", rr.text);
                return out;
            }

            JSObject out = new JSObject();
            out.put("kind", "share");
            out.put("name", name);
            out.put("mime", mime);
            if (rr.text != null) out.put("text", rr.text);
            if (subject != null && !subject.isEmpty()) out.put("title", subject);
            if (text != null && !text.isEmpty()) out.put("url", text);
            return out;
        }

        if (text == null || text.trim().isEmpty()) return null;

        JSObject out = new JSObject();
        out.put("kind", "share");
        out.put("mime", "text/plain");
        out.put("text", text);
        if (subject != null && !subject.isEmpty()) out.put("title", subject);
        return out;
    }

    private boolean isHtml(String mime, String name, String text) {
        if (mime != null && mime.toLowerCase().contains("html")) return true;
        if (name != null && name.toLowerCase().endsWith(".html")) return true;
        if (text != null) {
            String t = text.trim().toLowerCase();
            return t.startsWith("<!doctype html") || t.startsWith("<html");
        }
        return false;
    }

    private boolean isBackupJson(String mime, String name, String text) {
        if (text == null || text.isEmpty()) return false;
        if (name != null && name.contains("shell-backup")) return true;
        if (mime != null && mime.contains("json")) {
            return text.contains("\"app\":\"shell\"") || text.contains("\"app\": \"shell\"");
        }
        return false;
    }

    private static class ReadResult {
        String text;
        String name;
        String mime;
    }

    private ReadResult readUri(Uri uri, String hintMime) {
        try {
            String mime = hintMime;
            if (mime == null || mime.isEmpty() || "*/*".equals(mime)) {
                mime = getContext().getContentResolver().getType(uri);
            }
            if (mime == null || mime.isEmpty()) {
                String ext = MimeTypeMap.getFileExtensionFromUrl(uri.toString());
                if (ext != null) {
                    String guessed = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext.toLowerCase());
                    if (guessed != null) mime = guessed;
                }
            }

            String name = queryName(uri);
            InputStream in = null;
            if ("file".equals(uri.getScheme())) {
                java.io.File f = new java.io.File(uri.getPath());
                name = name != null ? name : f.getName();
                in = new java.io.FileInputStream(f);
            } else {
                in = getContext().getContentResolver().openInputStream(uri);
            }
            if (in == null) return null;

            ByteArrayOutputStream buf = new ByteArrayOutputStream();
            byte[] chunk = new byte[8192];
            int n;
            int total = 0;
            while ((n = in.read(chunk)) != -1) {
                total += n;
                if (total > MAX_BYTES) {
                    in.close();
                    return null;
                }
                buf.write(chunk, 0, n);
            }
            in.close();

            ReadResult rr = new ReadResult();
            rr.name = name;
            rr.mime = mime;

            if (mime != null && (mime.startsWith("text/") || mime.contains("json") || mime.contains("html") || mime.contains("xml"))) {
                rr.text = buf.toString(StandardCharsets.UTF_8.name());
            } else {
                rr.text = buf.toString(StandardCharsets.UTF_8.name());
            }
            return rr;
        } catch (Exception e) {
            return null;
        }
    }

    private String queryName(Uri uri) {
        if (uri == null) return null;
        if ("file".equals(uri.getScheme())) {
            java.io.File f = new java.io.File(uri.getPath());
            return f.getName();
        }
        Cursor c = null;
        try {
            c = getContext().getContentResolver().query(uri, null, null, null, null);
            if (c != null && c.moveToFirst()) {
                int idx = c.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (idx >= 0) return c.getString(idx);
            }
        } catch (Exception ignored) {
        } finally {
            if (c != null) c.close();
        }
        String last = uri.getLastPathSegment();
        return last != null ? last : "shared";
    }
}
