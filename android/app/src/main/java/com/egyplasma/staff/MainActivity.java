package com.egyplasma.staff;

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(EGPrintPlugin.class); // printing (see EGPrintPlugin.java)
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }
}
