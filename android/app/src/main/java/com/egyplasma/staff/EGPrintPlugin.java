package com.egyplasma.staff;

import android.content.Context;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintManager;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Printing for the app. Android's WebView ignores window.print(), so the website calls
 * EGPrint.print() instead:
 *   print()             → prints the current page (its @media print styles apply)
 *   print({ html })     → prints a document the page built (attendance sheets, exam papers)
 * The system dialog also offers "Save as PDF".
 */
@CapacitorPlugin(name = "EGPrint")
public class EGPrintPlugin extends Plugin {

    private WebView printView; // keep a reference until printing has started

    @PluginMethod
    public void print(PluginCall call) {
        final String html = call.getString("html");
        final String title = call.getString("title", "EGYPlasma Staff");
        final String baseUrl = call.getString("baseUrl", "https://register.egyplasma.com/");
        getActivity().runOnUiThread(() -> {
            if (html == null || html.isEmpty()) {
                send(getBridge().getWebView(), title);
                call.resolve();
                return;
            }
            WebView wv = new WebView(getContext());
            printView = wv;
            wv.getSettings().setJavaScriptEnabled(false);
            wv.setWebViewClient(new WebViewClient() {
                @Override
                public void onPageFinished(WebView view, String url) {
                    send(view, title);
                    call.resolve();
                }
            });
            wv.loadDataWithBaseURL(baseUrl, html, "text/html", "UTF-8", null);
        });
    }

    private void send(WebView webView, String title) {
        PrintManager pm = (PrintManager) getActivity().getSystemService(Context.PRINT_SERVICE);
        PrintDocumentAdapter adapter = webView.createPrintDocumentAdapter(title);
        pm.print(title, adapter, new PrintAttributes.Builder()
            .setMediaSize(PrintAttributes.MediaSize.ISO_A4)
            .build());
    }
}
