package com.shike.app;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.widget.RemoteViews;

import org.json.JSONObject;

/**
 * Home-screen widget showing today's remaining calories, intake/budget progress,
 * and a one-tap shortcut to AI food scan.
 */
public class ShikeWidgetProvider extends AppWidgetProvider {
    private static final String PREFS = "shike_widget_state";
    private static final String KEY_JSON = "snapshot";

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        for (int id : appWidgetIds) {
            updateOne(context, appWidgetManager, id);
        }
    }

    static void saveAndRefresh(Context context, String json) {
        if (context == null || json == null) return;
        SharedPreferences prefs = context.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        prefs.edit().putString(KEY_JSON, json).apply();
        AppWidgetManager mgr = AppWidgetManager.getInstance(context);
        ComponentName cn = new ComponentName(context, ShikeWidgetProvider.class);
        int[] ids = mgr.getAppWidgetIds(cn);
        if (ids != null && ids.length > 0) {
            for (int id : ids) updateOne(context, mgr, id);
        }
    }

    private static void updateOne(Context context, AppWidgetManager mgr, int widgetId) {
        SharedPreferences prefs = context.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String raw = prefs.getString(KEY_JSON, "{}");
        int intake = 0, budget = 1800, remaining = 1800, waterMl = 0;
        try {
            JSONObject obj = new JSONObject(raw);
            intake = obj.optInt("intake", 0);
            budget = Math.max(1, obj.optInt("budget", 1800));
            remaining = obj.optInt("remaining", budget - intake);
            waterMl = obj.optInt("waterMl", 0);
        } catch (Exception ignored) { }

        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_shike);
        views.setTextViewText(R.id.widget_title, remaining >= 0 ? "今日还可摄入" : "今日已超出");
        views.setTextViewText(R.id.widget_remaining, Math.abs(remaining) + " kcal");
        views.setTextViewText(R.id.widget_sub, "已摄入 " + intake + " / " + budget + " kcal · 饮水 " + waterMl + "ml");
        int pct = Math.max(0, Math.min(100, (int) Math.round(intake * 100.0 / budget)));
        views.setProgressBar(R.id.widget_progress, 100, pct, false);

        Intent openApp = new Intent(context, MainActivity.class);
        openApp.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent piApp = PendingIntent.getActivity(context, 100, openApp, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        views.setOnClickPendingIntent(R.id.widget_root, piApp);

        Intent scanIntent = new Intent(context, MainActivity.class);
        scanIntent.putExtra("shike_action", "quick-scan");
        scanIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent piScan = PendingIntent.getActivity(context, 101, scanIntent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        views.setOnClickPendingIntent(R.id.widget_scan_btn, piScan);

        mgr.updateAppWidget(widgetId, views);
    }
}
