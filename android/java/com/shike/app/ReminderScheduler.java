package com.shike.app;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;

import org.json.JSONObject;

import java.util.Calendar;

/**
 * Schedules gentle daily local reminders (breakfast/lunch/dinner/water/weigh-in)
 * using platform AlarmManager without any background tracking SDK.
 */
final class ReminderScheduler {
    static final int CODE_BREAKFAST = 5101;
    static final int CODE_LUNCH = 5102;
    static final int CODE_DINNER = 5103;
    static final int CODE_WATER = 5104;
    static final int CODE_WEIGH = 5105;

    static void applyConfig(Context context, String json) throws Exception {
        JSONObject cfg = new JSONObject(json == null ? "{}" : json);
        cancelAll(context);
        if (!cfg.optBoolean("enabled", false)) return;

        scheduleDaily(context, CODE_BREAKFAST, cfg.optString("breakfast", "08:30"), "早餐时间到", "拍张照片或点常吃模板，1 秒记下早餐。");
        scheduleDaily(context, CODE_LUNCH, cfg.optString("lunch", "12:30"), "午餐时间到", "好好吃饭，顺手记下这一餐吧。");
        scheduleDaily(context, CODE_DINNER, cfg.optString("dinner", "19:00"), "晚餐轻记一下", "记录今天最后一餐，看看能量和蛋白进度。");
        if (cfg.optBoolean("water", true)) {
            scheduleDaily(context, CODE_WATER, "15:00", "记得喝口水", "下午补水时间，点进食刻记录一杯水。");
        }
        if (cfg.optBoolean("weighIn", false)) {
            scheduleWeeklyMonday(context, CODE_WEIGH, 7, 30, "周一晨起称重", "空腹称一下体重，连续趋势比单日波动更重要。");
        }
    }

    static void cancelAll(Context context) {
        AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        int[] codes = {CODE_BREAKFAST, CODE_LUNCH, CODE_DINNER, CODE_WATER, CODE_WEIGH};
        for (int code : codes) {
            Intent i = new Intent(context, ReminderReceiver.class);
            PendingIntent pi = PendingIntent.getBroadcast(context, code, i, PendingIntent.FLAG_NO_CREATE | PendingIntent.FLAG_IMMUTABLE);
            if (pi != null) { am.cancel(pi); pi.cancel(); }
        }
    }

    private static void scheduleDaily(Context context, int code, String hhmm, String title, String body) {
        int[] hm = parseTime(hhmm);
        Calendar cal = Calendar.getInstance();
        cal.set(Calendar.HOUR_OF_DAY, hm[0]);
        cal.set(Calendar.MINUTE, hm[1]);
        cal.set(Calendar.SECOND, 0);
        if (cal.getTimeInMillis() <= System.currentTimeMillis() + 5000) cal.add(Calendar.DAY_OF_YEAR, 1);

        AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        Intent i = new Intent(context, ReminderReceiver.class);
        i.putExtra("id", code);
        i.putExtra("title", title);
        i.putExtra("body", body);
        PendingIntent pi = PendingIntent.getBroadcast(context, code, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        am.setInexactRepeating(AlarmManager.RTC_WAKEUP, cal.getTimeInMillis(), AlarmManager.INTERVAL_DAY, pi);
    }

    private static void scheduleWeeklyMonday(Context context, int code, int hour, int minute, String title, String body) {
        Calendar cal = Calendar.getInstance();
        cal.set(Calendar.DAY_OF_WEEK, Calendar.MONDAY);
        cal.set(Calendar.HOUR_OF_DAY, hour);
        cal.set(Calendar.MINUTE, minute);
        cal.set(Calendar.SECOND, 0);
        if (cal.getTimeInMillis() <= System.currentTimeMillis() + 5000) cal.add(Calendar.WEEK_OF_YEAR, 1);

        AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        Intent i = new Intent(context, ReminderReceiver.class);
        i.putExtra("id", code);
        i.putExtra("title", title);
        i.putExtra("body", body);
        PendingIntent pi = PendingIntent.getBroadcast(context, code, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        am.setInexactRepeating(AlarmManager.RTC_WAKEUP, cal.getTimeInMillis(), AlarmManager.INTERVAL_DAY * 7L, pi);
    }

    private static int[] parseTime(String hhmm) {
        try {
            String[] p = String.valueOf(hhmm).split(":");
            int h = Math.max(0, Math.min(23, Integer.parseInt(p[0].trim())));
            int m = Math.max(0, Math.min(59, Integer.parseInt(p[1].trim())));
            return new int[]{h, m};
        } catch (Exception e) {
            return new int[]{12, 0};
        }
    }
}
