package app.shahid.teacher;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Typeface;
import android.text.TextPaint;
import android.text.TextUtils;
import android.util.TypedValue;
import android.view.View;

/**
 * شريط خطوات «نقل إلى مدرستي» أسفل الشاشة. خارج صفحة الموقع، فيبقى ظاهرًا وهي تنتقل من صفحة لأخرى.
 * الخطوة ونصها من madrasati-page.js (st.step وst.msg).
 */
class MadrasatiSteps extends View {
    private static final String[] NAMES = {"المدرسة", "الجدول", "الحصة", "المراجعة"};
    private static final int INK = 0xFF202124, GREEN = 0xFF0B6B4F, OFF = 0xFFE3E7E5, MUTED = 0xFF5F6B66;

    private final TextPaint p = new TextPaint(Paint.ANTI_ALIAS_FLAG);
    private int step = 1;
    private String msg = "أنقلك إلى الحصة…";

    MadrasatiSteps(Context c) {
        super(c);
        setBackgroundColor(0xFFFFFFFF);
        setAccessibilityLiveRegion(ACCESSIBILITY_LIVE_REGION_POLITE);
    }

    void show(String phase, int at, String text) {
        if (!"nav".equals(phase)) { setVisibility(GONE); return; }
        step = Math.max(1, Math.min(NAMES.length, at));
        if (!text.isEmpty()) msg = text;
        String d = msg + " الخطوة " + step + " من " + NAMES.length + ": " + NAMES[step - 1];
        if (!d.contentEquals(getContentDescription() == null ? "" : getContentDescription())) setContentDescription(d);
        setVisibility(VISIBLE);
        invalidate();
    }

    private float dp(float v) { return TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics()); }

    @Override protected void onDraw(Canvas c) {
        super.onDraw(c);
        float w = getWidth(), cell = w / NAMES.length, y = dp(52), r = dp(12);
        p.setStyle(Paint.Style.FILL);
        p.setColor(OFF);
        c.drawRect(0, 0, w, dp(1), p);
        p.setTypeface(Typeface.DEFAULT_BOLD);
        p.setTextSize(dp(14));
        p.setColor(INK);
        p.setTextAlign(Paint.Align.CENTER);
        c.drawText(TextUtils.ellipsize(msg, p, w - dp(32), TextUtils.TruncateAt.END).toString(), w / 2, dp(24), p);
        for (int i = 1; i < NAMES.length; i++) {   // من اليمين إلى اليسار
            p.setColor(i < step ? GREEN : OFF);
            c.drawRect(w - cell * (i + .5f), y - dp(1.5f), w - cell * (i - .5f), y + dp(1.5f), p);
        }
        for (int i = 1; i <= NAMES.length; i++) {
            float x = w - cell * (i - .5f);
            p.setColor(i <= step ? GREEN : OFF);
            c.drawCircle(x, y, r, p);
            if (i == step) { p.setColor(0xFFFFFFFF); c.drawCircle(x, y, r - dp(2.5f), p); }
            p.setTypeface(Typeface.DEFAULT_BOLD);
            p.setTextSize(dp(13));
            p.setColor(i < step ? 0xFFFFFFFF : i == step ? GREEN : MUTED);
            c.drawText(i < step ? "✓" : String.valueOf(i), x, y + dp(4.5f), p);
            p.setTypeface(i <= step ? Typeface.DEFAULT_BOLD : Typeface.DEFAULT);
            p.setTextSize(dp(12));
            p.setColor(i <= step ? GREEN : MUTED);
            c.drawText(NAMES[i - 1], x, y + dp(29), p);
        }
    }
}
