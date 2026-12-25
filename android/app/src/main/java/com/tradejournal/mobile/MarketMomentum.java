package com.tradejournal.mobile;

import java.util.HashMap;
import java.util.List;
import java.util.Map;

final class MarketMomentum {
    static final long MINUTE = 60_000L;
    static final int WINDOW = 15;
    static final int DEFAULT_POINTS = 100;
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

    static Reading read(List<Bar> bars, long end) {
        long start = end - WINDOW * MINUTE;
        Map<Long, Bar> indexed = new HashMap<>();
        for (Bar bar : bars) {
            if (bar.time < start || bar.time >= end || bar.time % MINUTE != 0 || !bar.valid()) continue;
            Bar previous = indexed.put(bar.time, bar);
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

    static boolean validSettings(int points, int streak) {
        return points >= 1 && points <= 10_000 && streak >= 2 && streak <= WINDOW;
    }

    static final class Gate {
        private long lastEnd;
        private long lastSignal;
        private boolean inWave;

        Gate(long lastSignal) {
            this.lastSignal = lastSignal;
            this.lastEnd = lastSignal;
            this.inWave = lastSignal > 0;
        }

        boolean shouldNotify(Reading reading, int points, int streak) {
            if (reading.end <= lastEnd) return false;
            if (reading.end - lastEnd > WINDOW * MINUTE) inWave = false;
            lastEnd = reading.end;
            if (reading.streak < streak || reading.points < points) {
                inWave = false;
                return false;
            }
            if (inWave || reading.end - lastSignal < WINDOW * MINUTE) return false;
            inWave = true;
            lastSignal = reading.end;
            return true;
        }
    }
}
