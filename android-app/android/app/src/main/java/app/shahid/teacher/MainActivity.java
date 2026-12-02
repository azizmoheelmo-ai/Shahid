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
}
