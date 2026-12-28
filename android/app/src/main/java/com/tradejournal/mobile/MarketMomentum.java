package com.tradejournal.mobile;

import java.util.HashMap;
import java.util.List;
import java.util.Map;

final class MarketMomentum {
    static final long MINUTE = 60_000L;
    static final int WINDOW = 15;
    static final int DEFAULT_MINUTES = 3;
    static final int DEFAULT_POINTS = 20;
    static final int DEFAULT_STREAK = 3;

    static final class Bar {
        final long time;
        final double open;
        final double close;

        Bar(long time, double open, double close) {
            this.time = time;
            this.open = open;
            this.close = close;
        }

        boolean valid() {
            return open > 0 && open < Double.POSITIVE_INFINITY
                && close > 0 && close < Double.POSITIVE_INFINITY;
        }
    }

    static final class Reading {
        final long end;
        final double points;
        final int streak;

        Reading(long end, double points, int streak) {
            this.end = end;
            this.points = points;
            this.streak = streak;
        }
    }

    static Reading read(List<Bar> bars, long end, int minutes) {
        if (minutes < 2 || minutes > WINDOW || end % MINUTE != 0) return null;
        long start = end - minutes * MINUTE;
        Map<Long, Bar> indexed = new HashMap<>();
        for (Bar bar : bars) {
            if (bar.time < start || bar.time >= end || !bar.valid()) continue;
            // CFD candle timestamps can include seconds. Keep only completed minute buckets.
            long minute = bar.time - bar.time % MINUTE;
            Bar previous = indexed.put(minute, bar);
            if (previous != null && (previous.open != bar.open || previous.close != bar.close)) return null;
        }
        int streak = 0;
        for (long time = start; time < end; time += MINUTE) {
            Bar bar = indexed.get(time);
            if (bar == null) return null;
            streak = bar.close > bar.open ? streak + 1 : 0;
        }
        return new Reading(end, indexed.get(end - MINUTE).close - indexed.get(start).open, streak);
    }

    static boolean validSettings(int points, int streak, int minutes) {
        return points >= 1 && points <= 10_000 && streak >= 2 && streak <= minutes
            && (minutes == 3 || minutes == 5 || minutes == 15);
    }

    static final class Gate {
        private final long cooldown;
        private long lastEnd;
        private long lastSignal;
        private boolean inWave;

        Gate(long lastSignal, int minutes) {
            this.cooldown = minutes * MINUTE;
            this.lastSignal = lastSignal;
            this.lastEnd = lastSignal;
            this.inWave = lastSignal > 0;
        }

        boolean shouldNotify(Reading reading, int points, int streak) {
            if (reading.end <= lastEnd) return false;
            if (reading.end - lastEnd > cooldown) inWave = false;
            lastEnd = reading.end;
            if (reading.streak < streak || reading.points < points) {
                inWave = false;
                return false;
            }
            if (inWave || (lastSignal > 0 && reading.end - lastSignal < cooldown)) return false;
            return true;
        }

        // Only suppress the next signal after delivery has actually been accepted.
        void delivered(Reading reading) {
            inWave = true;
            lastSignal = reading.end;
        }
    }
}
