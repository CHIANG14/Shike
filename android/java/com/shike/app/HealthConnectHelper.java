package com.shike.app;

import android.app.Activity;
import android.content.pm.PackageManager;
import android.health.connect.HealthConnectManager;
import android.health.connect.ReadRecordsRequestUsingFilters;
import android.health.connect.ReadRecordsResponse;
import android.health.connect.TimeInstantRangeFilter;
import android.health.connect.datatypes.ActiveCaloriesBurnedRecord;
import android.health.connect.datatypes.StepsRecord;
import android.os.Build;
import android.os.OutcomeReceiver;

import org.json.JSONArray;
import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Date;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executor;
import java.util.concurrent.TimeUnit;

/**
 * Zero-dependency Android 14+ (API 34+) platform Health Connect reader.
 * Reads recent daily steps and active calories burned; gracefully informs older devices.
 */
final class HealthConnectHelper {
    static final String PERM_STEPS = "android.permission.health.READ_STEPS";
    static final String PERM_CALORIES = "android.permission.health.READ_ACTIVE_CALORIES_BURNED";
    static final int REQ_HEALTH_PERMS = 4109;

    static JSONObject readRecent(Activity activity, int days, Executor executor) {
        JSONObject out = new JSONObject();
        try {
            if (Build.VERSION.SDK_INT < 34) {
                out.put("ok", false);
                out.put("code", "API_TOO_LOW");
                out.put("error", "系统级 Health Connect 需要 Android 14 及以上版本；当前系统可直接使用「运动截图/文字描述」快捷记录。");
                return out;
            }
            boolean hasSteps = activity.checkSelfPermission(PERM_STEPS) == PackageManager.PERMISSION_GRANTED;
            boolean hasCal = activity.checkSelfPermission(PERM_CALORIES) == PackageManager.PERMISSION_GRANTED;
            if (!hasSteps && !hasCal) {
                activity.runOnUiThread(() -> activity.requestPermissions(new String[]{PERM_STEPS, PERM_CALORIES}, REQ_HEALTH_PERMS));
                out.put("ok", false);
                out.put("code", "PERMISSION_REQUESTED");
                out.put("error", "已发起 Health Connect 步数与消耗授权请求；请在弹窗授权后再次点击「同步系统健康」。");
                return out;
            }

            HealthConnectManager mgr = activity.getSystemService(HealthConnectManager.class);
            if (mgr == null) {
                out.put("ok", false).put("error", "当前设备未启用 Health Connect 服务。");
                return out;
            }

            int span = Math.max(1, Math.min(days, 14));
            Instant end = Instant.now();
            Instant start = end.minus(span, ChronoUnit.DAYS);
            TimeInstantRangeFilter filter = new TimeInstantRangeFilter.Builder().setStartTime(start).setEndTime(end).build();

            final Map<String, Long> stepsByDate = new HashMap<>();
            final Map<String, Double> calByDate = new HashMap<>();
            final SimpleDateFormat df = new SimpleDateFormat("yyyy-MM-dd", Locale.US);

            if (hasSteps) {
                CountDownLatch latch = new CountDownLatch(1);
                ReadRecordsRequestUsingFilters<StepsRecord> req =
                        new ReadRecordsRequestUsingFilters.Builder<>(StepsRecord.class).setTimeRangeFilter(filter).build();
                mgr.readRecords(req, executor, new OutcomeReceiver<ReadRecordsResponse<StepsRecord>, android.health.connect.HealthConnectException>() {
                    @Override
                    public void onResult(ReadRecordsResponse<StepsRecord> response) {
                        for (StepsRecord r : response.getRecords()) {
                            String d = df.format(Date.from(r.getEndTime()));
                            Long prev = stepsByDate.get(d);
                            stepsByDate.put(d, (prev == null ? 0L : prev) + r.getCount());
                        }
                        latch.countDown();
                    }
                    @Override
                    public void onError(android.health.connect.HealthConnectException error) {
                        latch.countDown();
                    }
                });
                latch.await(15, TimeUnit.SECONDS);
            }

            if (hasCal) {
                CountDownLatch latch = new CountDownLatch(1);
                ReadRecordsRequestUsingFilters<ActiveCaloriesBurnedRecord> req =
                        new ReadRecordsRequestUsingFilters.Builder<>(ActiveCaloriesBurnedRecord.class).setTimeRangeFilter(filter).build();
                mgr.readRecords(req, executor, new OutcomeReceiver<ReadRecordsResponse<ActiveCaloriesBurnedRecord>, android.health.connect.HealthConnectException>() {
                    @Override
                    public void onResult(ReadRecordsResponse<ActiveCaloriesBurnedRecord> response) {
                        for (ActiveCaloriesBurnedRecord r : response.getRecords()) {
                            String d = df.format(Date.from(r.getEndTime()));
                            double kcal = r.getEnergy().getInCalories() / 1000.0;
                            Double prev = calByDate.get(d);
                            calByDate.put(d, (prev == null ? 0.0 : prev) + kcal);
                        }
                        latch.countDown();
                    }
                    @Override
                    public void onError(android.health.connect.HealthConnectException error) {
                        latch.countDown();
                    }
                });
                latch.await(15, TimeUnit.SECONDS);
            }

            Map<String, Boolean> allDates = new HashMap<>();
            for (String d : stepsByDate.keySet()) allDates.put(d, true);
            for (String d : calByDate.keySet()) allDates.put(d, true);

            String todayStr = df.format(new Date());
            long todaySteps = stepsByDate.containsKey(todayStr) ? stepsByDate.get(todayStr) : 0L;
            JSONArray records = new JSONArray();
            for (String d : allDates.keySet()) {
                long st = stepsByDate.containsKey(d) ? stepsByDate.get(d) : 0L;
                int kc = calByDate.containsKey(d) ? (int) Math.round(calByDate.get(d)) : 0;
                if (st <= 0 && kc <= 0) continue;
                JSONObject rec = new JSONObject();
                rec.put("id", "hc_" + d);
                rec.put("kind", "health_connect");
                rec.put("type", "walk");
                rec.put("date", d);
                rec.put("time", "20:00");
                rec.put("steps", st);
                rec.put("minutes", Math.max(10, (int) Math.round(st / 100.0)));
                rec.put("calories", kc);
                records.put(rec);
            }
            out.put("ok", true);
            out.put("provider", "Health Connect");
            out.put("todaySteps", todaySteps);
            out.put("records", records);
            return out;
        } catch (Exception e) {
            try {
                out.put("ok", false).put("error", "读取 Health Connect 失败：" + (e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage()));
            } catch (Exception ignored) { }
            return out;
        }
    }
}
