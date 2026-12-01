package com.reforged.discipline;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(ScreenTimeShieldPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
