package app.shahid.teacher;

import android.os.Bundle;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // must be registered before super.onCreate() builds the bridge
        registerPlugin(ShahidNativePlugin.class);
        super.onCreate(savedInstanceState);
        applyTextZoom();

        // The phone's back button: the page decides first (android-shim.js closes the open window, or goes back one screen);
        // only on the main page does the app go to the background, as other apps do (kept alive, not closed).
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                WebView wv = getBridge() == null ? null : getBridge().getWebView();
                if (wv == null) { moveTaskToBack(true); return; }
                wv.evaluateJavascript(
                    "(function(){try{return window.__shBack&&window.__shBack()?1:0}catch(e){return 0}})()",
                    v -> { if (!"1".equals(v)) moveTaskToBack(true); }
                );
            }
        });
    }

    /** أقصى تكبير لنصوص الصفحة: WebView يكبّرها بنسبة «حجم الخط» في الجوال كاملة، فخرجت العناوين والبطاقات
     *  أكبر من مكانها على جوال خطه مكبَّر (2026-12-02). من خطه عادي أو أصغر: كما هو؛ ومن كبّره: حتى 115% فقط.
     *  تغيير حجم الخط في الجوال يعيد إنشاء الشاشة (fontScale ليس في configChanges)، فيُعاد الحساب هنا. */
    static final int MAX_TEXT_ZOOM = 115;

    static int textZoomFor(float fontScale) {
        int z = Math.round(fontScale * 100f);
        if (z <= 0) z = 100;
        return Math.min(z, MAX_TEXT_ZOOM);
    }

    private void applyTextZoom() {
        WebView wv = getBridge() == null ? null : getBridge().getWebView();
        if (wv == null) return;
        wv.getSettings().setTextZoom(textZoomFor(getResources().getConfiguration().fontScale));
    }
}
