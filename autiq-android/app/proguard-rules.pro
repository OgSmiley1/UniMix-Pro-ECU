# Keep the SPP bridge surface so @JavascriptInterface methods aren't stripped.
-keepclassmembers class com.autiq.garage.BluetoothSppBridge {
    public *;
}
-keep class androidx.webkit.** { *; }
