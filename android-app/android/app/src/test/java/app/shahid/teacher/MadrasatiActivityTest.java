package app.shahid.teacher;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class MadrasatiActivityTest {
    private static final String APP = "shahid-classroom.vercel.app";

    @Test public void httpsOnlyAndNeverTheAppsOwnOrigin() {
        assertTrue(MadrasatiActivity.allowed("https", "schools.madrasati.sa", APP));
        assertTrue(MadrasatiActivity.allowed("https", "login.microsoftonline.com", APP));
        assertFalse(MadrasatiActivity.allowed("http", "schools.madrasati.sa", APP));
        assertFalse(MadrasatiActivity.allowed("intent", "x", APP));
        assertFalse(MadrasatiActivity.allowed("https", APP, APP));
        assertFalse(MadrasatiActivity.allowed("https", "Shahid-Classroom.vercel.app.", APP));
        assertFalse(MadrasatiActivity.allowed("https", "schools.madrasati.sa", ""));
        assertFalse(MadrasatiActivity.allowed("https", null, APP));
    }
}
