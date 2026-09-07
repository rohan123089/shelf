package com.rohan.shelf.incoming;

import android.app.Activity;
import android.content.ClipData;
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
import java.util.ArrayList;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Receives ACTION_VIEW (open an HTML file), ACTION_SEND / SEND_MULTIPLE
 * (share into Shelf), and ACTION_PROCESS_TEXT (select text → Shelf) from
 * other Android apps. JS reads the payload once via consume() or the
 * "incoming" listener, then routes it to a tool or the share picker.
 *
 * Intents must land on MainActivity (see plugin AndroidManifest) so
 * singleTask + configChanges keep an open tool alive across share / rotate.
 */
@CapacitorPlugin(name = "Incoming")
public class IncomingPlugin extends Plugin {

    /** Same extra Homescreen uses — do not treat as incoming content. */
    private static final String EXTRA_HOME_PATH = "shelf_home_path";

    private static final int MAX_BYTES = 2 * 1024 * 1024;

    private static final Pattern URL_IN_TEXT = Pattern.compile("(?i)https?://[^\\s<>\"']+");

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
        if (Intent.ACTION_SEND_MULTIPLE.equals(action)) {
            return parseSendMultiple(intent);
        }
        if (Intent.ACTION_PROCESS_TEXT.equals(action)) {
            return parseProcessText(intent);
        }
        return null;
    }

    /** Select text in another app → overflow menu → Shelf. */
    private JSObject parseProcessText(Intent intent) {
        CharSequence cs = intent.getCharSequenceExtra(Intent.EXTRA_PROCESS_TEXT);
        if (cs == null) return null;
        String text = cs.toString().trim();
        if (text.isEmpty()) return null;

        JSObject out = new JSObject();
        out.put("kind", "share");
        out.put("mime", "text/plain");
        out.put("text", text);
        out.put("source", "selection");
        String url = firstUrl(text);
        if (url != null) out.put("url", url);
        return out;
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
        String text = extraText(intent);
        String subject = intent.getStringExtra(Intent.EXTRA_SUBJECT);
        Uri stream = intent.getParcelableExtra(Intent.EXTRA_STREAM);

        // IG / YT / some OEMs put the link or URI only in ClipData.
        ClipData clip = intent.getClipData();
        if (clip != null) {
            for (int i = 0; i < clip.getItemCount(); i++) {
                ClipData.Item item = clip.getItemAt(i);
                if (item == null) continue;
                if (text == null || text.trim().isEmpty()) {
                    CharSequence cs = item.getText();
                    if (cs != null && cs.length() > 0) {
                        text = cs.toString();
                    } else {
                        try {
                            CharSequence coerced = item.coerceToText(getContext());
                            if (coerced != null && coerced.length() > 0) {
                                String s = coerced.toString().trim();
                                if (!s.isEmpty() && !s.equals(String.valueOf(item.getUri()))) {
                                    text = s;
                                }
                            }
                        } catch (Exception ignored) {
                        }
                    }
                }
                if (stream == null && item.getUri() != null) {
                    stream = item.getUri();
                }
            }
        }

        String url = firstUrl(text);
        String type = intent.getType();

        // Image (+ optional caption) shares: prefer the URL in EXTRA_TEXT /
        // ClipData over reading the bitmap as fake "text".
        if (stream != null && isImageMime(type, stream) && url != null) {
            return shareFromText(text, subject, url);
        }

        if (stream != null) {
            return shareFromStream(stream, type, subject, text, "share");
        }

        if (text == null || text.trim().isEmpty()) return null;
        return shareFromText(text, subject, url);
    }

    private JSObject shareFromText(String text, String subject, String url) {
        JSObject out = new JSObject();
        out.put("kind", "share");
        out.put("mime", "text/plain");
        out.put("text", text);
        out.put("source", "share");
        if (subject != null && !subject.isEmpty()) out.put("title", subject);
        if (url != null) out.put("url", url);
        return out;
    }

    private JSObject parseSendMultiple(Intent intent) {
        ArrayList<Uri> streams = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
        if (streams == null || streams.isEmpty()) {
            return parseSend(intent);
        }

        String text = extraText(intent);
        String url = firstUrl(text);
        if (url != null && allImageStreams(streams, intent.getType())) {
            return shareFromText(text, intent.getStringExtra(Intent.EXTRA_SUBJECT), url);
        }

        StringBuilder joined = new StringBuilder();
        String firstName = null;
        String firstMime = intent.getType();
        int n = 0;
        for (Uri stream : streams) {
            if (stream == null) continue;
            ReadResult rr = readUri(stream, intent.getType());
            if (rr == null || rr.text == null || rr.text.isEmpty()) continue;
            if (firstName == null) firstName = rr.name;
            if (rr.mime != null) firstMime = rr.mime;
            if (joined.length() > 0) joined.append("\n\n---\n\n");
            if (rr.name != null && !rr.name.isEmpty()) {
                joined.append("[").append(rr.name).append("]\n");
            }
            joined.append(rr.text);
            n++;
            if (joined.length() > MAX_BYTES) break;
        }

        if (n == 0) return parseSend(intent);

        String mime = firstMime != null ? firstMime : "text/plain";
        String name = firstName != null ? firstName : "shared";
        String body = joined.toString();

        if (n == 1 && isHtml(mime, name, body)) {
            JSObject out = new JSObject();
            out.put("kind", "html");
            out.put("name", name.toLowerCase().endsWith(".html") ? name : name + ".html");
            out.put("mime", "text/html");
            out.put("text", body);
            return out;
        }

        JSObject out = new JSObject();
        out.put("kind", "share");
        out.put("name", n > 1 ? (n + " files") : name);
        out.put("mime", mime);
        out.put("text", body);
        out.put("source", "share");
        String subject = intent.getStringExtra(Intent.EXTRA_SUBJECT);
        if (subject != null && !subject.isEmpty()) out.put("title", subject);
        if (url != null) out.put("url", url);
        return out;
    }

    private JSObject shareFromStream(Uri stream, String hintMime, String subject, String text, String source) {
        ReadResult rr = readUri(stream, hintMime);
        if (rr == null) {
            // Stream unreadable — still salvage a URL / caption if present.
            String url = firstUrl(text);
            if (url != null || (text != null && !text.trim().isEmpty())) {
                return shareFromText(text != null ? text : url, subject, url);
            }
            return null;
        }

        String mime = rr.mime != null ? rr.mime : (hintMime != null ? hintMime : "*/*");
        String name = rr.name != null ? rr.name : "shared";
        String url = firstUrl(text);

        if (isImageMime(mime, null) && url != null) {
            return shareFromText(text, subject, url);
        }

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
        out.put("source", source);
        if (rr.text != null) out.put("text", rr.text);
        else if (text != null && !text.isEmpty()) out.put("text", text);
        if (subject != null && !subject.isEmpty()) out.put("title", subject);
        if (url != null) out.put("url", url);
        return out;
    }

    private static String extraText(Intent intent) {
        String text = intent.getStringExtra(Intent.EXTRA_TEXT);
        if (text != null) return text;
        CharSequence cs = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
        return cs != null ? cs.toString() : null;
    }

    private static String firstUrl(String text) {
        if (text == null) return null;
        String trimmed = text.trim();
        if (trimmed.isEmpty()) return null;
        if (trimmed.matches("(?i)https?://\\S+") && !trimmed.contains(" ") && !trimmed.contains("\n")) {
            return trimmed;
        }
        Matcher m = URL_IN_TEXT.matcher(trimmed);
        return m.find() ? m.group() : null;
    }

    private boolean isImageMime(String mime, Uri uri) {
        if (mime != null) {
            String m = mime.toLowerCase();
            if (m.startsWith("image/")) return true;
        }
        if (uri != null) {
            try {
                String resolved = getContext().getContentResolver().getType(uri);
                if (resolved != null && resolved.toLowerCase().startsWith("image/")) return true;
            } catch (Exception ignored) {
            }
            String name = queryName(uri);
            if (name != null) {
                String n = name.toLowerCase();
                if (n.endsWith(".jpg") || n.endsWith(".jpeg") || n.endsWith(".png")
                    || n.endsWith(".gif") || n.endsWith(".webp") || n.endsWith(".heic")
                    || n.endsWith(".heif") || n.endsWith(".bmp")) {
                    return true;
                }
            }
        }
        return false;
    }

    private boolean allImageStreams(ArrayList<Uri> streams, String hintMime) {
        if (isImageMime(hintMime, null)) return true;
        boolean any = false;
        for (Uri u : streams) {
            if (u == null) continue;
            any = true;
            if (!isImageMime(null, u)) return false;
        }
        return any;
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

    private boolean looksLikeText(String mime, String name) {
        if (mime != null) {
            String m = mime.toLowerCase();
            if (m.startsWith("text/")) return true;
            if (m.contains("json") || m.contains("html") || m.contains("xml") || m.contains("csv")) return true;
            if (m.contains("javascript") || m.contains("ofx") || m.contains("x-ofx")) return true;
        }
        if (name != null) {
            String n = name.toLowerCase();
            return n.endsWith(".csv") || n.endsWith(".tsv") || n.endsWith(".txt")
                || n.endsWith(".json") || n.endsWith(".html") || n.endsWith(".htm")
                || n.endsWith(".xml") || n.endsWith(".ofx") || n.endsWith(".qfx")
                || n.endsWith(".md") || n.endsWith(".log");
        }
        return false;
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

            // Prefer UTF-8 for text-like shares (notes, CSV, OFX, HTML). Binary
            // still comes through as a UTF-8 attempt so tools can decide.
            if (looksLikeText(mime, name) || mime == null) {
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
