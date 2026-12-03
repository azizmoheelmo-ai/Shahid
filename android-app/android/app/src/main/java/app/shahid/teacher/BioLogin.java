package app.shahid.teacher;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyPermanentlyInvalidatedException;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import androidx.fragment.app.FragmentActivity;
import java.nio.charset.StandardCharsets;
import java.security.KeyFactory;
import java.security.KeyPairGenerator;
import java.security.KeyStore;
import java.security.PrivateKey;
import java.security.PublicKey;
import java.security.spec.MGF1ParameterSpec;
import java.security.spec.X509EncodedKeySpec;
import javax.crypto.Cipher;
import javax.crypto.spec.OAEPParameterSpec;
import javax.crypto.spec.PSource;

/**
 * الدخول بالبصمة بعد تسجيل الخروج (2026-12-03). كلمة المرور تُشفَّر بمفتاح RSA داخل Android Keystore:
 * - التشفير بالمفتاح العام (لا يحتاج بصمة)، فتُحدَّث كلمة المرور المحفوظة كلما دخل المعلم بكلمة مروره.
 * - فك التشفير بالمفتاح الخاص لا يتم إلا بعد بصمة قوية (BIOMETRIC_STRONG) في كل مرة، والمفتاح لا يغادر الجهاز.
 * - إضافة بصمة جديدة للجوال تُبطل المفتاح (setInvalidatedByBiometricEnrollment)، فيلزم الدخول بكلمة المرور مرة.
 * البريد يُحفظ ظاهرًا (يُعرض على الزر)، وكلمة المرور مشفّرة فقط؛ الملف خاص بالتطبيق ومستبعد من النسخ الاحتياطي.
 */
final class BioLogin {
    private BioLogin() {}

    static final String ALIAS = "shahid_bio_login";
    static final int AUTH = BiometricManager.Authenticators.BIOMETRIC_STRONG;
    private static final String TRANSFORM = "RSA/ECB/OAEPWithSHA-256AndMGF1Padding";
    // Keystore يدعم MGF1 بـSHA-1 فقط مع OAEP؛ نفس المواصفات في التشفير وفك التشفير
    private static final OAEPParameterSpec OAEP = new OAEPParameterSpec("SHA-256", "MGF1", MGF1ParameterSpec.SHA1, PSource.PSpecified.DEFAULT);

    interface Result { void done(String password, String error); }

    private static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences("shahid_bio_login", Context.MODE_PRIVATE);
    }

    static boolean available(Context c) {
        return BiometricManager.from(c).canAuthenticate(AUTH) == BiometricManager.BIOMETRIC_SUCCESS;
    }

    static String email(Context c) {
        SharedPreferences p = prefs(c);
        return p.contains("ct") ? p.getString("email", null) : null;
    }

    static void clear(Context c) {
        prefs(c).edit().clear().commit();
        try {
            KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
            ks.load(null);
            ks.deleteEntry(ALIAS);
        } catch (Exception ignored) { }
    }

    private static void createKey() throws Exception {
        KeyPairGenerator g = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_RSA, "AndroidKeyStore");
        KeyGenParameterSpec.Builder b = new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setKeySize(2048)
            .setDigests(KeyProperties.DIGEST_SHA256, KeyProperties.DIGEST_SHA1)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_RSA_OAEP)
            .setUserAuthenticationRequired(true)
            .setInvalidatedByBiometricEnrollment(true);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) b.setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG);
        g.initialize(b.build());
        g.generateKeyPair();
    }

    /** يحفظ (أو يحدّث) كلمة المرور مشفّرة — بلا بصمة: التشفير بالمفتاح العام */
    static void save(Context c, String email, String password) throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (!ks.containsAlias(ALIAS)) createKey();
        // مفتاح عام خارج Keystore (المفتاح العام لا يحتاج حماية، وKeystore يرفض OAEP بـSHA-256 أحيانًا للتشفير)
        PublicKey raw = ks.getCertificate(ALIAS).getPublicKey();
        PublicKey pub = KeyFactory.getInstance(raw.getAlgorithm()).generatePublic(new X509EncodedKeySpec(raw.getEncoded()));
        Cipher ci = Cipher.getInstance(TRANSFORM);
        ci.init(Cipher.ENCRYPT_MODE, pub, OAEP);
        byte[] ct = ci.doFinal(password.getBytes(StandardCharsets.UTF_8));
        if (!prefs(c).edit().putString("email", email).putString("ct", Base64.encodeToString(ct, Base64.NO_WRAP)).commit())
            throw new IllegalStateException("write failed");
    }

    /** يطلب البصمة ثم يفك تشفير كلمة المرور. أخطاء: no_login، invalidated (بصمة جديدة أُضيفت)، cancelled، failed */
    static void unlock(FragmentActivity a, Result r) {
        String ctB64 = prefs(a).getString("ct", null);
        if (ctB64 == null) { r.done(null, "no_login"); return; }
        final Cipher ci;
        try {
            KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
            ks.load(null);
            PrivateKey key = (PrivateKey) ks.getKey(ALIAS, null);
            if (key == null) { clear(a); r.done(null, "invalidated"); return; }
            ci = Cipher.getInstance(TRANSFORM);
            ci.init(Cipher.DECRYPT_MODE, key, OAEP);
        } catch (KeyPermanentlyInvalidatedException e) {
            clear(a); r.done(null, "invalidated"); return;
        } catch (Exception e) {
            r.done(null, "failed"); return;
        }
        BiometricPrompt p = new BiometricPrompt(a, ContextCompat.getMainExecutor(a), new BiometricPrompt.AuthenticationCallback() {
            @Override public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult res) {
                try {
                    Cipher done = res.getCryptoObject() == null ? null : res.getCryptoObject().getCipher();
                    if (done == null) { r.done(null, "failed"); return; }
                    byte[] pt = done.doFinal(Base64.decode(ctB64, Base64.NO_WRAP));
                    r.done(new String(pt, StandardCharsets.UTF_8), null);
                } catch (Exception e) { r.done(null, "failed"); }
            }
            @Override public void onAuthenticationError(int code, CharSequence msg) {
                boolean cancel = code == BiometricPrompt.ERROR_USER_CANCELED || code == BiometricPrompt.ERROR_NEGATIVE_BUTTON || code == BiometricPrompt.ERROR_CANCELED;
                r.done(null, cancel ? "cancelled" : "failed");
            }
        });
        p.authenticate(new BiometricPrompt.PromptInfo.Builder()
            .setTitle("الدخول بالبصمة")
            .setSubtitle(prefs(a).getString("email", ""))
            .setNegativeButtonText("إلغاء")
            .setAllowedAuthenticators(AUTH)
            .build(), new BiometricPrompt.CryptoObject(ci));
    }
}
