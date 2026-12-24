package app.shahid.teacher;

import android.annotation.SuppressLint;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.text.TextUtils;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebStorage;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.ImageButton;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.PopupWindow;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;
import androidx.activity.OnBackPressedCallback;
import androidx.appcompat.app.AlertDialog;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.Iterator;
import java.util.LinkedHashSet;
import java.util.Locale;
import java.util.Set;
import org.json.JSONException;
import org.json.JSONObject;
import org.json.JSONTokener;

/**
 * منصة مدرستي في شاشة منفصلة داخل التطبيق.
 * ومعها «نقل إلى مدرستي»: حضور حصة واحدة من شاهد يُعبّأ في الصفحة، والمعلم يراجع ويضغط «حفظ» بنفسه.
 * الكود (assets/madrasati-page.js) يعمل داخل schools.madrasati.sa وحده، وبعد ظهور /Dashboards/Schools فقط (أي بعد الدخول)،
 * فلا يعمل على صفحات الدخول. لا تُقرأ كلمة المرور ولا الكوكيز، ولا ترسل الشاشة أي بيانات لخادم.
 * العزل: WebView عادي بلا جسر Capacitor وبلا addJavascriptInterface، ونطاق شاهد نفسه محجوب هنا
 * (WebView يشارك localStorage بين شاشات التطبيق لنفس النطاق، وفيه جلسة شاهد).
 */
public class MadrasatiActivity extends AppCompatActivity {
    static final String START_URL = "https://schools.madrasati.sa/";
    static final String EXTRA_APP_HOST = "appHost";
    static final String EXTRA_JOB = "job";
    static final String EXTRA_USER = "user";
    static final String MADRASATI_HOST = "schools.madrasati.sa";
    static final String SCHOOLS_PATH = "/dashboards/schools";
    /** على الجوال وحده: معرّفات (بلا أسماء) وحالة نقل كل حصة */
    static final String PREFS = "shahid_madrasati";
    private static final int POLL_MS = 700;

    private JSONObject job;
    /** أسماء مدرستي للمربوطين، تنتظر أن يأخذها شاهد مرة واحدة. في الذاكرة فقط، لا تُكتب على القرص */
    private static String names;
    static synchronized String takeNames() { String n = names; names = null; return n; }
    private static synchronized void putNames(String n) { names = n; }
    /** قائمة الفصل المقروءة (معرّف واسم)، تنتظر أن يأخذها شاهد. في الذاكرة فقط */
    private static String roster;
    static synchronized String takeRoster() { String r = roster; roster = null; return r; }
    private static synchronized void putRoster(String r) { roster = r; }
    private boolean inside = false;   // بعد الدخول: ظهرت صفحة المدارس
    private final Runnable poll = this::pollPage;

    private WebView web;
    private TextView hostView;                       // النطاق داخل شريط العنوان
    private TextView note;                           // سطر الحالة تحته، يظهر عند الحاجة فقط
    private ImageView lock;
    private ImageButton reload;
    private PopupWindow menu;
    private ProgressBar bar;
    private MadrasatiSteps steps;
    private String appHost = "";
    private String lastError = "";
    private int progress = 0;
    private boolean started = false;   // وصل أول رد من الموقع
    /** الموقع لا يرد: بلا هذا تبقى الشاشة بيضاء بلا سبب (تجربة المالك 2026-12-22) */
    private static final int SLOW_MS = 20000;
    private final Runnable slow = () -> {
        if (started) return;
        lastError = "لا رد من الموقع خلال 20 ثانية";
        note("⏳ الموقع لا يرد حتى الآن. جرّب إيقاف VPN أو تغيير الشبكة، ثم «تحديث»");
    };
    /** أسماء النطاقات فقط (بلا مسار ولا معاملات: قد تحمل رموز دخول) */
    private final Set<String> hosts = new LinkedHashSet<>();

    /** https وحده، وأي نطاق عدا نطاق شاهد: نطاقات الدخول غير معروفة بعد، لذلك يُعرض النطاق دائمًا أعلى الشاشة. */
    static boolean allowed(String scheme, String host, String appHost) {
        if (scheme == null || host == null || host.isEmpty() || appHost == null || appHost.isEmpty()) return false;
        if (!scheme.equalsIgnoreCase("https")) return false;
        String h = host.toLowerCase(Locale.ROOT);
        while (h.endsWith(".")) h = h.substring(0, h.length() - 1);
        return !h.isEmpty() && !h.equals(appHost.toLowerCase(Locale.ROOT));
    }

    /** هل يُشغَّل كود النقل في هذه الصفحة؟ wasInside = كان مسموحًا في الصفحة السابقة */
    static boolean runsOn(String scheme, String host, int port, String path, boolean wasInside) {
        if (!"https".equalsIgnoreCase(scheme) || !MADRASATI_HOST.equalsIgnoreCase(host) || (port != -1 && port != 443)) return false;
        String p = path == null ? "" : path.toLowerCase(Locale.ROOT);
        if (p.isEmpty() || p.equals("/")) return false;
        // بأجزاء المسار لا بأي موضع فيه: «lessons» تحتوي «sso»
        for (String part : p.split("/")) if (part.matches("(log-?in|log-?out|sign-?in|sign-?out|account|auth|identity|password|saml).*|sso")) return false;
        return wasInside || p.equals(SCHOOLS_PATH) || p.startsWith(SCHOOLS_PATH + "/");
    }

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        String h = getIntent().getStringExtra(EXTRA_APP_HOST);
        if (h == null || h.isEmpty()) { finish(); return; }
        appHost = h;
        String user = getIntent().getStringExtra(EXTRA_USER);
        if (user == null || user.isEmpty()) { finish(); return; }
        String j = getIntent().getStringExtra(EXTRA_JOB);
        if (j != null) {
            try { job = new JSONObject(j); job.put("run", String.valueOf(System.currentTimeMillis())); job.put("strip", true); job.put("saved", savedBefore()); }
            catch (JSONException e) { finish(); return; }
        }

        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setSupportMultipleWindows(false);   // window.open يفتح في الشاشة نفسها
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);
        s.setBuiltInZoomControls(true);
        s.setDisplayZoomControls(false);
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, true);   // الدخول الموحّد ينتقل بين نطاقات
        web.setWebViewClient(new Client());
        web.setWebChromeClient(new WebChromeClient() {
            @Override public void onProgressChanged(WebView v, int p) {
                progress = p;
                bar.setProgress(p);
                bar.setVisibility(p >= 100 ? View.INVISIBLE : View.VISIBLE);
                loading(p < 100);
            }
        });
        setContentView(layout());

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override public void handleOnBackPressed() { if (web.canGoBack()) web.goBack(); else finish(); }
        });
        // جوال يستعمله معلمان: جلسة مدرستي للأول لا تُفتح للثاني أبدًا
        if (otherOwner(prefs().getString("owner", null), user)) signOut(() -> own(user)); else own(user);
    }

    static boolean otherOwner(String owner, String user) { return owner != null && !owner.equals(user); }

    /** لا تُحمَّل أي صفحة قبل هذا، ولا يُكتب المالك الجديد إلا بعد اكتمال المسح */
    private void own(String user) {
        prefs().edit().putString("owner", user).commit();
        ready = true;
        start();
    }

    private boolean ready = false;   // «تحديث» قبل اكتمال مسح جلسة غيره لا يفتح شيئًا

    private void start() {
        if (!ready) return;
        started = false;
        lastError = "";
        lock.setVisibility(View.GONE);
        hostView.setText(MADRASATI_HOST);
        note("⏳ جارٍ الاتصال بمدرستي…");
        hostView.removeCallbacks(slow);
        hostView.postDelayed(slow, SLOW_MS);
        web.loadUrl(job == null ? START_URL : "https://" + MADRASATI_HOST + "/Dashboards/Schools");
    }

    // ---- النقل ---------------------------------------------------------------------------------------
    private SharedPreferences prefs() { return getSharedPreferences(PREFS, MODE_PRIVATE); }

    private boolean checkPage(String url) {
        Uri u = Uri.parse(url == null ? "" : url);
        inside = runsOn(u.getScheme(), u.getHost(), u.getPort(), u.getPath(), inside);
        return inside;
    }

    private void runJob(String url) {
        if (!checkPage(url)) {
            web.removeCallbacks(poll);
            steps.setVisibility(View.GONE);
            if (job != null && !failed) note("سجّل دخولك في مدرستي، ويبدأ النقل وحده بعد الدخول.");
            return;
        }
        if (job == null || job.optBoolean("done")) return;
        try {
            job.put("links", new JSONObject(prefs().getString("links", "{}")));
            web.evaluateJavascript(script() + "\n;window.__shMdr.start(" + JSONObject.quote(job.toString()) + ");\nwindow.__shMdr.state();", this::take);
            web.removeCallbacks(poll);
            web.postDelayed(poll, POLL_MS);
        } catch (IOException | JSONException e) { toast("تعذّر بدء النقل"); }
    }

    private String script() throws IOException {
        return asset("public/madrasati-match.js") + "\n;" + asset("madrasati-page.js");
    }

    private String asset(String name) throws IOException {
        try (InputStream in = getAssets().open(name)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[16384];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            return out.toString("UTF-8");
        }
    }

    private void pollPage() {
        if (isDestroyed() || job == null || !inside || !checkPage(web.getUrl())) return;
        web.evaluateJavascript("window.__shMdr?window.__shMdr.state():''", v -> {
            if (isDestroyed()) return;
            take(v);
            if (isFinishing()) return;
            web.removeCallbacks(poll);
            web.postDelayed(poll, POLL_MS);
        });
    }

    private void take(String v) {
        if (isDestroyed() || isFinishing() || v == null) return;
        try {
            Object o = new JSONTokener(v).nextValue();
            if (!(o instanceof String) || ((String) o).isEmpty()) return;
            JSONObject s = new JSONObject((String) o);
            steps.show(s.optString("phase"), s.optInt("step"), s.optString("msg"));
            onState(s);
            if (s.optBoolean("back")) finish();   // «رجوع إلى شاهد» بعد حفظ الحالة
        } catch (JSONException ignored) { }
    }

    /** الحضور نفسه تأكد حفظه في مدرستي سابقًا */
    private boolean savedBefore() throws JSONException {
        String s = prefs().getString("st_" + job.optString("lessonId"), null);
        if (s == null) return false;
        JSONObject o = new JSONObject(s);
        return o.optString("sig").equals(job.optString("sig")) && o.optString("phase").matches("saved|same");
    }

    private String lastPhase = "", lastLinks = "";

    private void onState(JSONObject s) throws JSONException {
        // الربط الذي أكّده المعلم يُحفظ فورًا، ولو لم يكمل التعبئة
        JSONObject add = s.optJSONObject("links");
        if (add != null && !add.toString().equals(lastLinks)) {
            lastLinks = add.toString();
            JSONObject all = new JSONObject(prefs().getString("links", "{}"));
            for (Iterator<String> i = add.keys(); i.hasNext(); ) { String k = i.next(); all.put(k, add.get(k)); }
            prefs().edit().putString("links", all.toString()).commit();
            job.put("links", all);
        }
        JSONObject full = s.optJSONObject("names");
        if (full != null && full.length() > 0) putNames(full.toString());
        JSONObject list = s.optJSONObject("roster");
        if (list != null) putRoster(list.toString());
        String phase = s.optString("phase");
        if (phase.equals("roster")) { finish(); return; }   // قراءة القائمة انتهت: العودة إلى شاهد
        if (phase.equals(lastPhase)) return;
        lastPhase = phase;
        if (phase.equals("filled") && s.has("targets")) {
            job.put("targets", s.getJSONObject("targets"));
            job.put("left", s.optInt("left"));
            job.put("approval", s.optBoolean("approval"));
            remember("filled");
        } else if (phase.equals("same") || phase.equals("unsaved")) {   // لا فرق: محفوظ بدليل، أو بقي ضغط «حفظ»
            job.put("left", s.optInt("left"));
            job.put("approval", s.optBoolean("approval"));
            remember(phase);
        } else if (phase.equals("saved")) {
            remember("saved");
            job.put("done", true);   // انتهى النقل: لا يعود في الصفحات التالية
        } else if (phase.equals("stopped") && job.has("targets")) {   // تراجع
            job.remove("targets");
            prefs().edit().remove("st_" + job.getString("lessonId")).commit();
        }
    }

    private void remember(String phase) throws JSONException {
        JSONObject o = new JSONObject();
        o.put("phase", phase);
        o.put("sig", job.getString("sig"));
        o.put("left", job.optInt("left"));
        o.put("approval", job.optBoolean("approval"));
        prefs().edit().putString("st_" + job.getString("lessonId"), o.toString()).commit();
    }

    private View layout() {
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setLayoutDirection(View.LAYOUT_DIRECTION_RTL);
        root.setBackgroundColor(Color.WHITE);

        LinearLayout top = new LinearLayout(this);
        top.setGravity(Gravity.CENTER_VERTICAL);
        top.setPadding(dp(4), dp(4), dp(4), dp(4));
        top.addView(icon(R.drawable.ic_web_close, "إغلاق", v -> finish()));

        LinearLayout pill = new LinearLayout(this);
        pill.setGravity(Gravity.CENTER_VERTICAL);
        pill.setPadding(dp(12), 0, dp(8), 0);
        pill.setBackground(rounded(0xFFF1F3F4, 22, getResources().getDisplayMetrics().density));
        lock = new ImageView(this);
        lock.setImageResource(R.drawable.ic_web_lock);
        lock.setVisibility(View.GONE);
        pill.addView(lock, new LinearLayout.LayoutParams(dp(16), dp(16)));
        hostView = new TextView(this);
        hostView.setTextColor(INK);
        hostView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        hostView.setSingleLine(true);
        hostView.setEllipsize(TextUtils.TruncateAt.START);   // آخر النطاق هو ما يدل على صاحبه
        hostView.setTextDirection(View.TEXT_DIRECTION_LTR);
        hostView.setPadding(dp(6), 0, dp(6), 0);
        pill.addView(hostView, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        top.addView(pill, new LinearLayout.LayoutParams(0, dp(44), 1f));

        reload = icon(R.drawable.ic_web_refresh, "تحديث", v -> {
            if (progress > 0 && progress < 100 && started) web.stopLoading(); else if (started) web.reload(); else start();
        });
        top.addView(reload);
        top.addView(icon(R.drawable.ic_web_more, "المزيد", this::showMenu));
        root.addView(top);

        note = new TextView(this);
        note.setTextColor(INK);
        note.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        note.setPadding(dp(16), 0, dp(16), dp(8));
        note.setVisibility(View.GONE);
        root.addView(note);

        bar = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        root.addView(bar, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(3)));
        root.addView(web, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));
        steps = new MadrasatiSteps(this);
        steps.setVisibility(View.GONE);
        root.addView(steps, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(92)));

        WindowCompat.getInsetsController(getWindow(), root).setAppearanceLightStatusBars(true);
        WindowCompat.getInsetsController(getWindow(), root).setAppearanceLightNavigationBars(true);
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        // لا شيء تحت شريط الحالة، ولوحة المفاتيح لا تغطي حقل كلمة المرور
        ViewCompat.setOnApplyWindowInsetsListener(root, (v, in) -> {
            Insets i = in.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout() | WindowInsetsCompat.Type.ime());
            v.setPadding(i.left, i.top, i.right, i.bottom);
            return WindowInsetsCompat.CONSUMED;
        });
        return root;
    }

    private static final int INK = 0xFF202124, GREEN = 0xFF0B6B4F;

    private boolean failed = false;   // رسالة الخطأ تبقى ظاهرة بعد انتهاء التحميل

    private void note(String t) {
        note.setText(t);
        note.setVisibility(t.isEmpty() ? View.GONE : View.VISIBLE);
    }

    private void fail() { failed = true; steps.setVisibility(View.GONE); note("⚠️ " + lastError); }

    private void loading(boolean on) {
        reload.setImageResource(on ? R.drawable.ic_web_close : R.drawable.ic_web_refresh);
        reload.setContentDescription(on ? "إيقاف التحميل" : "تحديث");
    }

    private static GradientDrawable rounded(int color, float r, float density) {
        GradientDrawable d = new GradientDrawable();
        d.setColor(color);
        d.setCornerRadius(r * density);
        return d;
    }

    private int ripple(int attr) {
        TypedValue v = new TypedValue();
        getTheme().resolveAttribute(attr, v, true);
        return v.resourceId;
    }

    private ImageButton icon(int res, String name, View.OnClickListener l) {
        ImageButton b = new ImageButton(this);
        b.setImageResource(res);
        b.setContentDescription(name);
        b.setBackgroundResource(ripple(android.R.attr.selectableItemBackgroundBorderless));
        b.setOnClickListener(l);
        b.setLayoutParams(new LinearLayout.LayoutParams(dp(48), dp(48)));
        return b;
    }

    // ---- القائمة والتكبير -----------------------------------------------------------------------------
    static final int[] ZOOMS = {40, 50, 67, 80, 90, 100, 110, 125, 150, 175, 200};

    /** النسبة التالية أو السابقة؛ والأقرب إن كانت المحفوظة غير معروفة */
    static int stepZoom(int now, int dir) {
        int at = 0;
        for (int i = 0; i < ZOOMS.length; i++) if (Math.abs(ZOOMS[i] - now) < Math.abs(ZOOMS[at] - now)) at = i;
        return ZOOMS[Math.max(0, Math.min(ZOOMS.length - 1, at + dir))];
    }

    private int zoom() { return stepZoom(prefs().getInt("zoom", 100), 0); }

    /** في صفحات مدرستي بعد الدخول فقط: لا كود على صفحات الدخول */
    private void applyZoom() {
        if (isDestroyed() || !checkPage(web.getUrl())) return;
        try { web.evaluateJavascript(asset("madrasati-view.js") + "\n;window.__shView(" + zoom() + ");", null); }
        catch (IOException ignored) { }
    }

    private void showMenu(View anchor) {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setLayoutDirection(View.LAYOUT_DIRECTION_RTL);
        box.setPadding(0, dp(6), 0, dp(6));
        box.setBackground(rounded(Color.WHITE, 14, getResources().getDisplayMetrics().density));

        LinearLayout nav = new LinearLayout(this);
        nav.setGravity(Gravity.CENTER);
        ImageButton back = icon(R.drawable.ic_web_back, "رجوع", v -> { menu.dismiss(); web.goBack(); });
        ImageButton fwd = icon(R.drawable.ic_web_forward, "تقدّم", v -> { menu.dismiss(); web.goForward(); });
        enable(back, web.canGoBack());
        enable(fwd, web.canGoForward());
        nav.addView(back);
        nav.addView(space());
        nav.addView(fwd);
        box.addView(nav);
        box.addView(line());

        LinearLayout z = new LinearLayout(this);
        z.setGravity(Gravity.CENTER_VERTICAL);
        z.setPadding(dp(16), 0, dp(8), 0);
        TextView label = text("حجم الصفحة", 16);
        z.addView(label, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        TextView pct = text(zoom() + "%", 16);
        pct.setGravity(Gravity.CENTER);
        pct.setContentDescription("الحجم الأصلي");
        pct.setOnClickListener(v -> setZoom(100, pct));
        TextView plus = text("+", 26), minus = text("−", 26);
        plus.setContentDescription("تكبير");
        minus.setContentDescription("تصغير");
        for (TextView t : new TextView[]{plus, minus}) { t.setGravity(Gravity.CENTER); t.setTextColor(GREEN); t.setBackgroundResource(ripple(android.R.attr.selectableItemBackgroundBorderless)); }
        plus.setOnClickListener(v -> setZoom(stepZoom(zoom(), 1), pct));
        minus.setOnClickListener(v -> setZoom(stepZoom(zoom(), -1), pct));
        z.addView(minus, new LinearLayout.LayoutParams(dp(48), dp(48)));
        z.addView(pct, new LinearLayout.LayoutParams(dp(56), dp(48)));
        z.addView(plus, new LinearLayout.LayoutParams(dp(48), dp(48)));
        box.addView(z);
        box.addView(line());

        box.addView(item("الصفحة الرئيسية لمدرستي", () -> { if (ready) web.loadUrl(inside ? "https://" + MADRASATI_HOST + "/Dashboards/Schools" : START_URL); }));
        box.addView(item("نسخ تقرير المشكلة", this::copyReport));
        box.addView(item("تسجيل الخروج ومسح الجلسة", this::confirmSignOut));

        menu = new PopupWindow(box, dp(290), ViewGroup.LayoutParams.WRAP_CONTENT, true);
        menu.setBackgroundDrawable(new ColorDrawable(Color.TRANSPARENT));
        menu.setElevation(dp(8));
        menu.showAsDropDown(anchor, 0, -dp(44));
    }

    private void setZoom(int z, TextView pct) {
        prefs().edit().putInt("zoom", z).apply();
        pct.setText(z + "%");
        if (checkPage(web.getUrl())) applyZoom(); else toast("يُطبَّق بعد دخولك مدرستي");
    }

    private void enable(View v, boolean on) { v.setEnabled(on); v.setAlpha(on ? 1f : 0.3f); }

    private View space() { View v = new View(this); v.setLayoutParams(new LinearLayout.LayoutParams(dp(48), 1)); return v; }

    private View line() {
        View v = new View(this);
        v.setBackgroundColor(0xFFE8EAED);
        v.setLayoutParams(new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, Math.max(1, dp(1))));
        return v;
    }

    private TextView text(String t, int sp) {
        TextView v = new TextView(this);
        v.setText(t);
        v.setTextColor(INK);
        v.setTextSize(TypedValue.COMPLEX_UNIT_SP, sp);
        return v;
    }

    private View item(String t, Runnable go) {
        TextView v = text(t, 16);
        v.setGravity(Gravity.CENTER_VERTICAL);
        v.setPadding(dp(16), 0, dp(16), 0);
        v.setMinHeight(dp(48));
        v.setBackgroundResource(ripple(android.R.attr.selectableItemBackground));
        v.setOnClickListener(x -> { menu.dismiss(); go.run(); });
        return v;
    }

    private int dp(int v) { return Math.round(v * getResources().getDisplayMetrics().density); }

    private void toast(String m) { Toast.makeText(this, m, Toast.LENGTH_LONG).show(); }

    /** ما يلزم لمعرفة سبب الرفض: النطاقات والخطأ وإصدار المتصفح، بلا روابط كاملة وبلا أي محتوى من الصفحة. */
    private void copyReport() {
        String wv = "?";
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && WebView.getCurrentWebViewPackage() != null) wv = WebView.getCurrentWebViewPackage().versionName;
        String r = "تجربة مدرستي\nAndroid " + Build.VERSION.RELEASE + " · WebView " + wv
            + "\nالنطاقات: " + (hosts.isEmpty() ? "لا شيء" : String.join(" > ", hosts))
            + "\nالتحميل: " + progress + "% · " + (started ? "وصل رد" : "لم يصل رد")
            + "\nآخر خطأ: " + (lastError.isEmpty() ? "لا يوجد" : lastError);
        if (!checkPage(web.getUrl())) { copy(r); return; }
        // بنية الصفحة بلا أسماء ولا أرقام: ما يلزم لإصلاح النقل إن توقف
        try {
            web.evaluateJavascript(script() + "\n;window.__shMdr.probe();", v -> {
                String p = "";
                try { p = String.valueOf(new JSONTokener(v).nextValue()); } catch (JSONException ignored) { }
                copy(r + "\n" + p);
            });
        } catch (IOException e) { copy(r); }
    }

    private void copy(String r) {
        ClipboardManager cm = (ClipboardManager) getSystemService(CLIPBOARD_SERVICE);
        cm.setPrimaryClip(ClipData.newPlainText("madrasati", r));
        toast("نُسخ التقرير بلا أسماء ولا أرقام");
    }

    private void confirmSignOut() {
        new AlertDialog.Builder(this)
            .setMessage("تسجيل الخروج من مدرستي ومسح جلستها من هذا الجوال؟ دخولك في شاهد لا يتأثر.")
            .setPositiveButton("خروج", (d, w) -> signOut(this::start))
            .setNegativeButton("إلغاء", null)
            .show();
    }

    /** الكوكيز كلها (شاهد لا يستعملها)، وتخزين نطاقات مدرستي وحدها: deleteAllData كان سيمحو بيانات شاهد المحلية. */
    private void signOut(Runnable then) {
        web.stopLoading();
        inside = false;
        web.removeCallbacks(poll);
        WebStorage st = WebStorage.getInstance();
        st.deleteOrigin("https://schools.madrasati.sa");
        st.deleteOrigin("https://login.microsoftonline.com");
        for (String h : hosts) st.deleteOrigin("https://" + h);
        CookieManager.getInstance().removeAllCookies(ok -> {
            CookieManager.getInstance().flush();
            if (isDestroyed()) return;
            web.clearHistory();
            then.run();
        });
    }

    @Override protected void onPause() {
        super.onPause();
        CookieManager.getInstance().flush();   // تبقى الجلسة لو أغلق أندرويد التطبيق
    }

    @Override protected void onDestroy() {
        if (menu != null) menu.dismiss();
        if (web != null) {
            hostView.removeCallbacks(slow);
            web.removeCallbacks(poll);
            ((ViewGroup) web.getParent()).removeView(web);
            web.destroy();
        }
        super.onDestroy();
    }

    private class Client extends WebViewClient {
        private boolean ok(Uri u) { return allowed(u.getScheme(), u.getHost(), appHost); }

        @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
            Uri u = r.getUrl();
            if (ok(u) || !r.isForMainFrame()) return false;
            lastError = "رابط لم يُفتح: " + u.getScheme() + "://" + (u.getHost() == null ? "" : u.getHost());
            toast("هذا الرابط لا يُفتح من هنا");
            return true;
        }

        /** يشمل ما لا يمرّ بالدالة أعلاه (إرسال النماذج والإطارات): نطاق شاهد لا يُحمَّل هنا أبدًا */
        @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
            Uri u = r.getUrl();
            String s = u.getScheme();
            if (s == null || !(s.equalsIgnoreCase("https") || s.equalsIgnoreCase("http")) || ok(u)) return null;
            return new WebResourceResponse("text/plain", "utf-8", 403, "Blocked", null, new ByteArrayInputStream(new byte[0]));
        }

        @Override public void onPageStarted(WebView v, String url, Bitmap icon) {
            String h = Uri.parse(url).getHost();
            started = true;
            hostView.setText(h == null ? "" : h);
            lock.setVisibility(url.startsWith("https://") ? View.VISIBLE : View.GONE);
            note("");
            failed = false;
            if (h != null) hosts.add(h);
        }

        @Override public void onPageCommitVisible(WebView v, String url) { applyZoom(); }

        @Override public void onPageFinished(WebView v, String url) { runJob(url); applyZoom(); }

        @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
            if (!r.isForMainFrame()) return;
            started = true;
            lastError = r.getUrl().getHost() + ": " + e.getDescription();
            fail();
        }

        @Override public void onReceivedHttpError(WebView v, WebResourceRequest r, WebResourceResponse e) {
            if (!r.isForMainFrame()) return;
            started = true;
            lastError = r.getUrl().getHost() + ": HTTP " + e.getStatusCode();
            fail();
        }

        /** الافتراضي يلغي الاتصال (شهادة غير موثوقة) بلا أي رسالة: نُبقي الإلغاء ونُظهر السبب */
        @Override public void onReceivedSslError(WebView v, android.webkit.SslErrorHandler h, android.net.http.SslError e) {
            h.cancel();
            started = true;
            lastError = Uri.parse(e.getUrl()).getHost() + ": شهادة الموقع غير موثوقة (" + e.getPrimaryError() + ")";
            fail();
        }

        @Override public boolean onRenderProcessGone(WebView v, android.webkit.RenderProcessGoneDetail d) {
            toast("توقفت الصفحة. افتحها من جديد");
            finish();
            return true;
        }
    }
}
