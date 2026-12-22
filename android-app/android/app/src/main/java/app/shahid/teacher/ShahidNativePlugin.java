package app.shahid.teacher;

import android.content.ActivityNotFoundException;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.ParcelFileDescriptor;
import android.print.PageRange;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintDocumentInfo;
import android.print.PrintManager;
import android.provider.MediaStore;
import android.util.Base64;
import android.webkit.MimeTypeMap;
import android.view.Window;
import android.webkit.WebView;
import androidx.core.content.FileProvider;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Pattern;

/**
 * What the WebView cannot do for the web app (see android-shim.js):
 * save a file the app produced, print the page, open a link outside the app.
 * Files arrive in base64 chunks (a whole PDF in one string can exhaust memory).
 */
@CapacitorPlugin(name = "ShahidNative")
public class ShahidNativePlugin extends Plugin {

    private static final class Pending {
        String name, mime;
        File tmp;
        OutputStream out;
    }

    private final Map<String, Pending> pending = new HashMap<>();

    /** The strips behind the status and navigation bars: the page's background, icons readable on it (android-shim.js). */
    // ---- جلسة الدخول (android-shim.js: __shAuthStorage) -------------------------------------------------
    // localStorage في WebView يُكتب على القرص متأخرًا (حتى دقيقة)، فإن أغلق أندرويد التطبيق قبلها ضاع رمز الجلسة
    // المجدَّد وبقي القديم، والقديم يرفضه الخادم (استُعمل)، فيطلب الدخول كل مرة (2026-12-02).
    // هنا تُكتب الجلسة فورًا (commit). مفاتيح جلسة Supabase وحدها، وملف خاص بالتطبيق مستبعد من النسخ الاحتياطي.
    private static final Pattern AUTH_KEY = Pattern.compile("^sb-[a-z0-9]{1,40}-auth-token(-code-verifier)?$");

    private SharedPreferences authPrefs() {
        return getContext().getSharedPreferences("shahid_auth", Context.MODE_PRIVATE);
    }

    private String authKey(PluginCall call) {
        String k = call.getString("key", "");
        if (k == null || !AUTH_KEY.matcher(k).matches()) { call.reject("key not allowed"); return null; }
        return k;
    }

    @PluginMethod
    public void authGet(PluginCall call) {
        String k = authKey(call);
        if (k == null) return;
        JSObject r = new JSObject();
        String v = authPrefs().getString(k, null);
        r.put("value", v == null ? JSObject.NULL : v);
        call.resolve(r);
    }

    @PluginMethod
    public void authSet(PluginCall call) {
        String k = authKey(call);
        if (k == null) return;
        String v = call.getString("value", null);
        if (v == null || v.length() > 64 * 1024) { call.reject("bad value"); return; }
        if (authPrefs().edit().putString(k, v).commit()) call.resolve(); else call.reject("write failed");
    }

    @PluginMethod
    public void authRemove(PluginCall call) {
        String k = authKey(call);
        if (k == null) return;
        if (authPrefs().edit().remove(k).commit()) call.resolve(); else call.reject("write failed");
    }

    // ---- الدخول بالبصمة (BioLogin؛ android-shim.js) -------------------------------------------------------
    @PluginMethod
    public void bioStatus(PluginCall call) {
        JSObject r = new JSObject();
        r.put("available", BioLogin.available(getContext()));
        String e = BioLogin.email(getContext());
        r.put("email", e == null ? JSObject.NULL : e);
        call.resolve(r);
    }

    @PluginMethod
    public void bioSave(PluginCall call) {
        String email = call.getString("email", ""), pw = call.getString("password", "");
        if (email == null || pw == null || email.isEmpty() || email.length() > 254 || pw.isEmpty() || pw.length() > 128) { call.reject("bad input"); return; }
        if (!BioLogin.available(getContext())) { call.reject("unavailable"); return; }
        try { BioLogin.save(getContext(), email, pw); call.resolve(); }
        catch (Exception e) { BioLogin.clear(getContext()); call.reject("save failed", e); }
    }

    @PluginMethod
    public void bioUnlock(PluginCall call) {
        getBridge().executeOnMainThread(() -> BioLogin.unlock(getActivity(), (pw, err) -> {
            if (err != null) { call.reject(err, err); return; }
            JSObject r = new JSObject();
            r.put("email", BioLogin.email(getContext()));
            r.put("password", pw);
            call.resolve(r);
        }));
    }

    @PluginMethod
    public void bioClear(PluginCall call) {
        BioLogin.clear(getContext());
        call.resolve();
    }

    @PluginMethod
    public void bars(PluginCall call) {
        int r = clamp(call.getInt("r", 255)), g = clamp(call.getInt("g", 255)), b = clamp(call.getInt("b", 255));
        boolean light = Boolean.TRUE.equals(call.getBoolean("light", true));
        getBridge().executeOnMainThread(() -> {
            Window w = getActivity().getWindow();
            w.getDecorView().setBackgroundColor(Color.rgb(r, g, b));
            WindowInsetsControllerCompat c = WindowCompat.getInsetsController(w, w.getDecorView());
            c.setAppearanceLightStatusBars(light);
            c.setAppearanceLightNavigationBars(light);
            call.resolve();
        });
    }

    private static int clamp(Integer v) { return v == null ? 255 : Math.max(0, Math.min(255, v)); }

    @PluginMethod
    public void begin(PluginCall call) {
        String name = safeName(call.getString("name", "file"));
        String mime = call.getString("mime", "application/octet-stream");
        try {
            File dir = new File(getContext().getCacheDir(), "share");
            if (!dir.exists() && !dir.mkdirs()) throw new IOException("no cache dir");
            Pending p = new Pending();
            p.name = name;
            p.mime = mime;
            p.tmp = new File(dir, UUID.randomUUID().toString());
            p.out = new FileOutputStream(p.tmp);
            String id = UUID.randomUUID().toString();
            synchronized (pending) { pending.put(id, p); }
            JSObject r = new JSObject();
            r.put("id", id);
            call.resolve(r);
        } catch (IOException e) {
            call.reject("begin failed", e);
        }
    }

    @PluginMethod
    public void chunk(PluginCall call) {
        Pending p = get(call);
        if (p == null) return;
        try {
            p.out.write(Base64.decode(call.getString("data", ""), Base64.DEFAULT));
            call.resolve();
        } catch (IOException | IllegalArgumentException e) {
            call.reject("write failed", e);
        }
    }

    @PluginMethod
    public void abort(PluginCall call) {
        Pending p = take(call);
        if (p == null) return;
        closeQuietly(p);
        //noinspection ResultOfMethodCallIgnored
        p.tmp.delete();
        call.resolve();
    }

    @PluginMethod
    public void finish(PluginCall call) {
        Pending p = take(call);
        if (p == null) return;
        try {
            p.out.close();
            JSObject r = new JSObject();
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                // Android 10+: straight into «التنزيلات», no storage permission needed
                Uri uri = toDownloads(p);
                //noinspection ResultOfMethodCallIgnored
                p.tmp.delete();
                r.put("where", "downloads");
                r.put("uri", uri.toString());
            } else {
                // older phones: the share sheet (save to Files/Drive, send by WhatsApp…)
                File named = new File(p.tmp.getParentFile(), p.name);
                //noinspection ResultOfMethodCallIgnored
                named.delete();
                if (!p.tmp.renameTo(named)) throw new IOException("rename failed");
                share(named, p.mime);
                r.put("where", "share");
            }
            call.resolve(r);
        } catch (IOException e) {
            closeQuietly(p);
            //noinspection ResultOfMethodCallIgnored
            p.tmp.delete();
            call.reject("save failed", e);
        }
    }

    private Uri toDownloads(Pending p) throws IOException {
        ContentResolver cr = getContext().getContentResolver();
        ContentValues v = new ContentValues();
        v.put(MediaStore.MediaColumns.DISPLAY_NAME, p.name);
        v.put(MediaStore.MediaColumns.MIME_TYPE, mimeOf(p));
        v.put(MediaStore.MediaColumns.RELATIVE_PATH, "Download/Shahid");
        v.put(MediaStore.MediaColumns.IS_PENDING, 1);
        Uri uri = cr.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
        if (uri == null) throw new IOException("insert failed");
        try (OutputStream out = cr.openOutputStream(uri); java.io.InputStream in = new java.io.FileInputStream(p.tmp)) {
            if (out == null) throw new IOException("no stream");
            byte[] buf = new byte[64 * 1024];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
        } catch (IOException e) {
            cr.delete(uri, null, null);
            throw e;
        }
        v.clear();
        v.put(MediaStore.MediaColumns.IS_PENDING, 0);
        cr.update(uri, v, null, null);
        return uri;
    }

    private void share(File f, String mime) {
        Context ctx = getContext();
        Uri uri = FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".fileprovider", f);
        Intent send = new Intent(Intent.ACTION_SEND);
        send.setType(mime);
        send.putExtra(Intent.EXTRA_STREAM, uri);
        send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        Intent chooser = Intent.createChooser(send, f.getName());
        chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        ctx.startActivity(chooser);
    }

    @PluginMethod
    public void print(final PluginCall call) {
        final String title = call.getString("title", "Shahid");
        getActivity().runOnUiThread(() -> {
            try {
                WebView wv = getBridge().getWebView();
                PrintManager pm = (PrintManager) getActivity().getSystemService(Context.PRINT_SERVICE);
                final PrintDocumentAdapter inner = wv.createPrintDocumentAdapter(title);
                // resolve only when Android's print dialog is closed (printed or cancelled)
                PrintDocumentAdapter outer = new PrintDocumentAdapter() {
                    @Override public void onStart() { inner.onStart(); }
                    @Override public void onLayout(PrintAttributes o, PrintAttributes n, CancellationSignal c, LayoutResultCallback cb, Bundle b) { inner.onLayout(o, n, c, cb, b); }
                    @Override public void onWrite(PageRange[] pages, ParcelFileDescriptor d, CancellationSignal c, WriteResultCallback cb) { inner.onWrite(pages, d, c, cb); }
                    @Override public void onFinish() { inner.onFinish(); call.resolve(); }
                };
                pm.print(title, outer, new PrintAttributes.Builder().setMediaSize(PrintAttributes.MediaSize.ISO_A4).build());
            } catch (RuntimeException e) {
                call.reject("print failed", e);
            }
        });
    }

    @PluginMethod
    public void openExternal(PluginCall call) {
        String url = call.getString("url", "");
        Uri u = Uri.parse(url);
        String s = u.getScheme() == null ? "" : u.getScheme().toLowerCase();
        if (!(s.equals("https") || s.equals("http") || s.equals("mailto") || s.equals("tel") || s.equals("sms") || s.equals("whatsapp"))) {
            call.reject("scheme not allowed");
            return;
        }
        try {
            Intent i = new Intent(Intent.ACTION_VIEW, u);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            call.resolve();
        } catch (ActivityNotFoundException e) {
            call.reject("no app", e);
        }
    }

    // ---- تجربة مدرستي (MadrasatiActivity): نسخة .trial وحدها ----------------------------------------------
    private boolean isTrial() { return getContext().getPackageName().endsWith(".trial"); }

    @PluginMethod
    public void madrasatiStatus(PluginCall call) {
        JSObject r = new JSObject();
        r.put("available", isTrial());
        call.resolve(r);
    }

    /** حالة نقل حصة (بلا أسماء): MadrasatiActivity.remember */
    @PluginMethod
    public void madrasatiState(PluginCall call) {
        JSObject r = new JSObject();
        String s = !isTrial() ? null : getContext().getSharedPreferences(MadrasatiActivity.PREFS, Context.MODE_PRIVATE)
            .getString("st_" + call.getString("lessonId", ""), null);
        r.put("state", s == null ? JSObject.NULL : s);
        call.resolve(r);
    }

    /** أسماء مدرستي للطلاب المربوطين (مرة واحدة ثم تُمحى من الذاكرة) */
    @PluginMethod
    public void madrasatiNames(PluginCall call) {
        JSObject r = new JSObject();
        String s = isTrial() ? MadrasatiActivity.takeNames() : null;
        r.put("names", s == null ? JSObject.NULL : s);
        call.resolve(r);
    }

    /** قائمة فصل قُرئت من مدرستي (مرة واحدة ثم تُمحى من الذاكرة) */
    @PluginMethod
    public void madrasatiRoster(PluginCall call) {
        JSObject r = new JSObject();
        String s = isTrial() ? MadrasatiActivity.takeRoster() : null;
        r.put("roster", s == null ? JSObject.NULL : s);
        call.resolve(r);
    }

    /** ربط طلاب شاهد بمعرّفات مدرستي (بلا أسماء): يقرأ الكل، ويضيف ما أكّده المعلم في شاهد */
    @PluginMethod
    public void madrasatiLinks(PluginCall call) {
        if (!isTrial()) { call.reject("unavailable"); return; }
        try {
            android.content.SharedPreferences p = getContext().getSharedPreferences(MadrasatiActivity.PREFS, Context.MODE_PRIVATE);
            org.json.JSONObject all = new org.json.JSONObject(p.getString("links", "{}"));
            JSObject add = call.getObject("add", null);
            if (add != null && add.length() > 0) {
                for (java.util.Iterator<String> i = add.keys(); i.hasNext(); ) {
                    String k = i.next(), v = add.getString(k);
                    if (k.length() <= 64 && v != null && v.length() <= 100) all.put(k, v);
                }
                p.edit().putString("links", all.toString()).commit();
            }
            JSObject r = new JSObject();
            r.put("links", all.toString());
            call.resolve(r);
        } catch (org.json.JSONException e) { call.reject("bad links"); }
    }

    @PluginMethod
    public void madrasatiOpen(PluginCall call) {
        if (!isTrial()) { call.reject("unavailable"); return; }
        Intent i = new Intent(getActivity(), MadrasatiActivity.class);
        i.putExtra(MadrasatiActivity.EXTRA_APP_HOST, getBridge().getHost());
        JSObject job = call.getObject("job", null);
        if (job != null) {
            String s = job.toString();
            if (s.length() > 100 * 1024) { call.reject("too big"); return; }
            i.putExtra(MadrasatiActivity.EXTRA_JOB, s);
        }
        i.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);   // نقرة مزدوجة لا تفتح شاشتين
        getActivity().startActivity(i);
        call.resolve();
    }

    // ---- helpers --------------------------------------------------------------------------------

    private Pending get(PluginCall call) {
        Pending p;
        synchronized (pending) { p = pending.get(call.getString("id", "")); }
        if (p == null) call.reject("unknown id");
        return p;
    }

    private Pending take(PluginCall call) {
        Pending p;
        synchronized (pending) { p = pending.remove(call.getString("id", "")); }
        if (p == null) call.reject("unknown id");
        return p;
    }

    private static void closeQuietly(Pending p) {
        try { p.out.close(); } catch (IOException ignored) { }
    }

    private static String mimeOf(Pending p) {
        if (p.mime != null && !p.mime.isEmpty() && !p.mime.equals("application/octet-stream")) return p.mime;
        int dot = p.name.lastIndexOf('.');
        String ext = dot < 0 ? "" : p.name.substring(dot + 1).toLowerCase();
        String m = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
        return m != null ? m : "application/octet-stream";
    }

    /** a file name only: no folders, no characters Android refuses */
    private static String safeName(String n) {
        String s = n.replaceAll("[\\\\/:*?\"<>|\\x00-\\x1f]+", "").trim();
        if (s.isEmpty() || s.equals(".") || s.equals("..")) s = "file";
        return s.length() > 120 ? s.substring(s.length() - 120) : s;
    }
}
