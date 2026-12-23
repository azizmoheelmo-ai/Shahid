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

    @Test public void anotherTeacherNeverGetsThePreviousSession() {
        assertTrue(MadrasatiActivity.otherOwner("u1", "u2"));
        assertFalse(MadrasatiActivity.otherOwner("u1", "u1"));
        assertFalse(MadrasatiActivity.otherOwner(null, "u1"));
    }

    private static boolean runs(String scheme, String host, String path, boolean inside) {
        return MadrasatiActivity.runsOn(scheme, host, -1, path, inside);
    }

    @Test public void transferScriptRunsOnlyInsideMadrasatiAfterSignIn() {
        String m = "schools.madrasati.sa";
        assertTrue(runs("https", m, "/Dashboards/Schools", false));
        assertTrue(runs("https", m, "/Lessons/Manage/5", true));
        assertFalse(runs("https", m, "/Lessons/Manage/5", false));
        assertFalse(runs("https", m, "/", true));
        assertFalse(runs("https", m, "/Account/Login", true));
        assertFalse(runs("https", m, "/SignIn", true));
        assertFalse(runs("http", m, "/Dashboards/Schools", true));
        assertFalse(runs("https", "login.microsoftonline.com", "/Dashboards/Schools", true));
        assertFalse(runs("https", "schools.madrasati.sa.evil.com", "/Dashboards/Schools", true));
        assertFalse(MadrasatiActivity.runsOn("https", m, 8443, "/Dashboards/Schools", true));
    }

    @Test public void zoomStepsStayInRange() {
        org.junit.Assert.assertEquals(110, MadrasatiActivity.stepZoom(100, 1));
        org.junit.Assert.assertEquals(90, MadrasatiActivity.stepZoom(100, -1));
        org.junit.Assert.assertEquals(200, MadrasatiActivity.stepZoom(200, 1));
        org.junit.Assert.assertEquals(40, MadrasatiActivity.stepZoom(40, -1));
        org.junit.Assert.assertEquals(100, MadrasatiActivity.stepZoom(97, 0));
    }
}
