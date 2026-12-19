package com.tradejournal.mobile;

import android.net.Uri;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.plugin.util.HttpRequestHandler;

// The CFD ledger returns integer IDs longer than JS's safe integer range.
// Send JSON as text across the bridge, before the WebView rounds those IDs.
@CapacitorPlugin(name = "BitgetLedger")
public class BitgetLedgerPlugin extends Plugin {
    @PluginMethod
    public void read(PluginCall call) {
        Uri url = Uri.parse(call.getString("url", ""));
        if (!"https".equals(url.getScheme()) || !"/api/v3/cfd/account/financial-records".equals(url.getPath())) {
            call.reject("Invalid ledger endpoint");
            return;
        }
        try {
            JSObject response = HttpRequestHandler.request(call, "GET", getBridge());
            call.resolve(new JSObject().put("text", response.toString()));
        } catch (Exception e) {
            call.reject("Bitget 资金流水请求失败", e);
        }
    }
}
