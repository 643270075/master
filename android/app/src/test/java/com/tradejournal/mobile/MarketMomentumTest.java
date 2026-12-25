package com.tradejournal.mobile;

import static org.junit.Assert.*;

import org.junit.Test;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

public class MarketMomentumTest {
    private static final long END = 30_000 * MarketMomentum.MINUTE;

    private static List<MarketMomentum.Bar> candles(double rise, int trailingBull) {
        List<MarketMomentum.Bar> rows = new ArrayList<>();
        for (int i = 0; i < 15; i++) {
            long time = END - (15 - i) * MarketMomentum.MINUTE;
            double open = 27_000;
            double close = i >= 15 - trailingBull ? open + rise : open;
            rows.add(new MarketMomentum.Bar(time, open, close));
        }
        return rows;
    }

    @Test
    public void netRiseAndTrailingBullishCandlesMustBothQualify() {
        List<MarketMomentum.Bar> rows = candles(100, 3);
        Collections.reverse(rows);
        MarketMomentum.Reading reading = MarketMomentum.read(rows, END);
        assertEquals(100, reading.points, 0);
        assertEquals(3, reading.streak);
        assertTrue(new MarketMomentum.Gate(0).shouldNotify(reading, 100, 3));
        assertFalse(new MarketMomentum.Gate(0).shouldNotify(reading, 200, 3));
        assertFalse(new MarketMomentum.Gate(0).shouldNotify(reading, 100, 4));
    }

    @Test
    public void ignoresLiveBarAndRejectsStaleMissingAndConflictingBars() {
        List<MarketMomentum.Bar> rows = candles(100, 3);
        rows.add(new MarketMomentum.Bar(END, 27_000, 50_000));
        assertEquals(100, MarketMomentum.read(rows, END).points, 0);
        rows.remove(rows.size() - 1);
        assertNull(MarketMomentum.read(rows, END + MarketMomentum.MINUTE));
        rows.add(rows.get(0));
        assertNotNull(MarketMomentum.read(rows, END));
        rows.add(new MarketMomentum.Bar(rows.get(0).time, 27_000, 27_001));
        assertNull(MarketMomentum.read(rows, END));
        rows = candles(100, 3);
        rows.remove(6);
        assertNull(MarketMomentum.read(rows, END));
    }

    @Test
    public void intrawindowSpikeAndEarlierBullishCandlesAreNotEnough() {
        List<MarketMomentum.Bar> rows = candles(200, 5);
        long time = END - MarketMomentum.MINUTE;
        rows.set(14, new MarketMomentum.Bar(time, 27_090, 27_100));
        MarketMomentum.Reading reading = MarketMomentum.read(rows, END);
        assertEquals(100, reading.points, 0);
        assertFalse(new MarketMomentum.Gate(0).shouldNotify(reading, 200, 3));
        rows.set(14, new MarketMomentum.Bar(time, 27_200, 27_150));
        reading = MarketMomentum.read(rows, END);
        assertEquals(0, reading.streak);
        assertFalse(new MarketMomentum.Gate(0).shouldNotify(reading, 100, 3));
    }

    @Test
    public void oneNoticePerWaveWithCooldownAndRestartProtection() {
        MarketMomentum.Gate gate = new MarketMomentum.Gate(0);
        assertTrue(gate.shouldNotify(reading(0, 100), 100, 3));
        assertFalse(gate.shouldNotify(reading(0, 100), 100, 3));
        assertFalse(gate.shouldNotify(reading(10, 120), 100, 3));
        assertFalse(gate.shouldNotify(reading(20, 120), 100, 3));
        assertFalse(gate.shouldNotify(reading(21, 50), 100, 3));
        assertTrue(gate.shouldNotify(reading(22, 110), 100, 3));
        assertFalse(gate.shouldNotify(reading(23, 50), 100, 3));
        assertFalse(gate.shouldNotify(reading(24, 110), 100, 3));
        assertFalse(new MarketMomentum.Gate(END).shouldNotify(reading(1, 130), 100, 3));
    }

    private MarketMomentum.Reading reading(int offset, double points) {
        return new MarketMomentum.Reading(END + offset * MarketMomentum.MINUTE, points, 3);
    }
}
