package app.shahid.teacher;

import android.annotation.SuppressLint;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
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
import android.widget.Button;
import android.widget.LinearLayout;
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
import java.util.LinkedHashSet;
import java.util.Locale;
import java.util.Set;

/**
 * تجربة (نسخة .trial وحدها): منصة مدرستي في شاشة منفصلة، لمعرفة هل تقبل الدخول من داخل تطبيق.
 * عرض فقط: لا كود يُحقن في الصفحة، ولا تُقرأ كلمة المرور ولا الكوكيز ولا محتوى الصفحة.
 * العزل: WebView عادي بلا جسر Capacitor وبلا addJavascriptInterface، ونطاق شاهد نفسه محجوب هنا
 * (WebView يشارك localStorage بين شاشات التطبيق لنفس النطاق، وفيه جلسة شاهد).
 */
public class MadrasatiActivity extends AppCompatActivity {
    static final String START_URL = "https://schools.madrasati.sa/";
    static final String EXTRA_APP_HOST = "appHost";

    private WebView web;
    private TextView hostView;
    private ProgressBar bar;
    private String appHost = "";
    private String lastError = "";
    private int progress = 0;
    private boolean started = false;   // وصل أول رد من الموقع
    /** الموقع لا يرد: بلا هذا تبقى الشاشة بيضاء بلا سبب (تجربة المالك 2026-12-22) */
    private static final int SLOW_MS = 20000;
    private final Runnable slow = () -> {
        if (started) return;
        lastError = "لا رد من الموقع خلال 20 ثانية";
        hostView.setText("⏳ الموقع لا يرد حتى الآن. جرّب إيقاف VPN أو تغيير الشبكة، ثم «تحديث»");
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

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        String h = getIntent().getStringExtra(EXTRA_APP_HOST);
        if (h == null || h.isEmpty()) { finish(); return; }
        appHost = h;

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
            }
        });
        setContentView(layout());

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override public void handleOnBackPressed() { if (web.canGoBack()) web.goBack(); else finish(); }
        });
        start();
    }

    private void start() {
        started = false;
        lastError = "";
        hostView.setText("⏳ جارٍ الاتصال بـ " + Uri.parse(START_URL).getHost() + " …");
        hostView.removeCallbacks(slow);
        hostView.postDelayed(slow, SLOW_MS);
        web.loadUrl(START_URL);
    }

    private View layout() {
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setLayoutDirection(View.LAYOUT_DIRECTION_RTL);
        root.setBackgroundColor(Color.WHITE);

        LinearLayout top = new LinearLayout(this);
        top.addView(button("إغلاق", v -> finish()));
        top.addView(button("تحديث", v -> { if (started) web.reload(); else start(); }));
        top.addView(button("نسخ التقرير", v -> copyReport()));
        top.addView(button("خروج", v -> confirmSignOut()));
        root.addView(top);

        hostView = new TextView(this);
        hostView.setTextColor(Color.DKGRAY);
        hostView.setPadding(dp(12), 0, dp(12), dp(6));
        root.addView(hostView);

        bar = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        root.addView(bar, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(4)));
        root.addView(web, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));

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

    private Button button(String text, View.OnClickListener l) {
        Button b = new Button(this, null, android.R.attr.borderlessButtonStyle);
        b.setText(text);
        b.setTextColor(Color.BLACK);
        b.setMinWidth(0);
        b.setMinimumWidth(0);
        b.setOnClickListener(l);
        b.setLayoutParams(new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        return b;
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
        ClipboardManager cm = (ClipboardManager) getSystemService(CLIPBOARD_SERVICE);
        cm.setPrimaryClip(ClipData.newPlainText("madrasati", r));
        toast("نُسخ التقرير (أسماء المواقع والخطأ فقط)");
    }

    private void confirmSignOut() {
        new AlertDialog.Builder(this)
            .setMessage("تسجيل الخروج من مدرستي على هذا الجوال؟ دخولك في شاهد لا يتأثر.")
            .setPositiveButton("خروج", (d, w) -> signOut())
            .setNegativeButton("إلغاء", null)
            .show();
    }

    /** الكوكيز كلها (شاهد لا يستعملها)، وتخزين نطاقات مدرستي وحدها: deleteAllData كان سيمحو بيانات شاهد المحلية. */
    private void signOut() {
        web.stopLoading();
        WebStorage st = WebStorage.getInstance();
        st.deleteOrigin("https://schools.madrasati.sa");
        st.deleteOrigin("https://login.microsoftonline.com");
        for (String h : hosts) st.deleteOrigin("https://" + h);
        CookieManager.getInstance().removeAllCookies(ok -> {
            CookieManager.getInstance().flush();
            if (isDestroyed()) return;
            web.clearHistory();
            start();
        });
    }

    @Override protected void onPause() {
        super.onPause();
        CookieManager.getInstance().flush();   // تبقى الجلسة لو أغلق أندرويد التطبيق
    }

    @Override protected void onDestroy() {
        if (web != null) {
            hostView.removeCallbacks(slow);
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
            hostView.setText(h == null ? "" : "🔒 " + h);
            if (h != null) hosts.add(h);
        }

        @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
            if (!r.isForMainFrame()) return;
            started = true;
            lastError = r.getUrl().getHost() + ": " + e.getDescription();
            hostView.setText("⚠️ " + lastError);
        }

        @Override public void onReceivedHttpError(WebView v, WebResourceRequest r, WebResourceResponse e) {
            if (!r.isForMainFrame()) return;
            started = true;
            lastError = r.getUrl().getHost() + ": HTTP " + e.getStatusCode();
            hostView.setText("⚠️ " + lastError);
        }

        /** الافتراضي يلغي الاتصال (شهادة غير موثوقة) بلا أي رسالة: نُبقي الإلغاء ونُظهر السبب */
        @Override public void onReceivedSslError(WebView v, android.webkit.SslErrorHandler h, android.net.http.SslError e) {
            h.cancel();
            started = true;
            lastError = Uri.parse(e.getUrl()).getHost() + ": شهادة الموقع غير موثوقة (" + e.getPrimaryError() + ")";
            hostView.setText("⚠️ " + lastError);
        }

        @Override public boolean onRenderProcessGone(WebView v, android.webkit.RenderProcessGoneDetail d) {
            toast("توقفت الصفحة. افتحها من جديد");
            finish();
            return true;
        }
    }
}
