package com.lewdoherz.forte;

import java.io.File;
import java.util.Arrays;
import java.util.List;
import javax.xml.parsers.DocumentBuilderFactory;
import org.junit.Test;
import org.w3c.dom.Element;
import org.w3c.dom.NodeList;

import static org.junit.Assert.*;

public class MainActivityConfigTest {
    private static final String ANDROID = "http://schemas.android.com/apk/res/android";

    @Test public void rotationKeepsTheWebViewWithItsUnsavedRoutine() throws Exception {
        DocumentBuilderFactory factory = DocumentBuilderFactory.newInstance();
        factory.setNamespaceAware(true);
        NodeList activities = factory.newDocumentBuilder()
                .parse(new File("src/main/AndroidManifest.xml")).getElementsByTagName("activity");
        for (int i = 0; i < activities.getLength(); i++) {
            Element activity = (Element) activities.item(i);
            if (!".MainActivity".equals(activity.getAttributeNS(ANDROID, "name"))) continue;
            List<String> changes = Arrays.asList(activity.getAttributeNS(ANDROID, "configChanges").split("\\|"));
            assertTrue("Rotation must preserve the live editor", changes.contains("orientation"));
            assertTrue("The viewport changes size on rotation", changes.contains("screenSize"));
            assertFalse("Keep both orientations available", activity.hasAttributeNS(ANDROID, "screenOrientation"));
            assertEquals("adjustResize", activity.getAttributeNS(ANDROID, "windowSoftInputMode"));
            return;
        }
        fail("MainActivity missing");
    }
}
