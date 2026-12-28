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
        MarketMomentum.Reading reading = MarketMomentum.read(rows, END, 15);
        assertEquals(100, reading.points, 0);
        assertEquals(3, reading.streak);
        assertTrue(new MarketMomentum.Gate(0, 15).shouldNotify(reading, 100, 3));
        assertFalse(new MarketMomentum.Gate(0, 15).shouldNotify(reading, 200, 3));
        assertFalse(new MarketMomentum.Gate(0, 15).shouldNotify(reading, 100, 4));
    }

    @Test
    public void ignoresLiveBarAndRejectsStaleMissingAndConflictingBars() {
        List<MarketMomentum.Bar> rows = candles(100, 3);
        rows.add(new MarketMomentum.Bar(END, 27_000, 50_000));
        assertEquals(100, MarketMomentum.read(rows, END, 15).points, 0);
        rows.remove(rows.size() - 1);
        assertNull(MarketMomentum.read(rows, END + MarketMomentum.MINUTE, 15));
        rows.add(rows.get(0));
        assertNotNull(MarketMomentum.read(rows, END, 15));
        rows.add(new MarketMomentum.Bar(rows.get(0).time, 27_000, 27_001));
        assertNull(MarketMomentum.read(rows, END, 15));
        rows = candles(100, 3);
        rows.remove(6);
        assertNull(MarketMomentum.read(rows, END, 15));
    }

    @Test
    public void intrawindowSpikeAndEarlierBullishCandlesAreNotEnough() {
        List<MarketMomentum.Bar> rows = candles(200, 5);
        long time = END - MarketMomentum.MINUTE;
        rows.set(14, new MarketMomentum.Bar(time, 27_090, 27_100));
        MarketMomentum.Reading reading = MarketMomentum.read(rows, END, 15);
        assertEquals(100, reading.points, 0);
        assertFalse(new MarketMomentum.Gate(0, 15).shouldNotify(reading, 200, 3));
        rows.set(14, new MarketMomentum.Bar(time, 27_200, 27_150));
        reading = MarketMomentum.read(rows, END, 15);
        assertEquals(0, reading.streak);
        assertFalse(new MarketMomentum.Gate(0, 15).shouldNotify(reading, 100, 3));
    }

    @Test
    public void oneNoticePerWaveWithCooldownAndRestartProtection() {
        MarketMomentum.Gate gate = new MarketMomentum.Gate(0, 15);
        assertTrue(gate.shouldNotify(reading(0, 100), 100, 3));
        gate.delivered(reading(0, 100));
        assertFalse(gate.shouldNotify(reading(0, 100), 100, 3));
        assertFalse(gate.shouldNotify(reading(10, 120), 100, 3));
        assertFalse(gate.shouldNotify(reading(20, 120), 100, 3));
        assertFalse(gate.shouldNotify(reading(21, 50), 100, 3));
        assertTrue(gate.shouldNotify(reading(22, 110), 100, 3));
        gate.delivered(reading(22, 110));
        assertFalse(gate.shouldNotify(reading(23, 50), 100, 3));
        assertFalse(gate.shouldNotify(reading(24, 110), 100, 3));
        assertFalse(new MarketMomentum.Gate(END, 15).shouldNotify(reading(1, 130), 100, 3));
    }

    @Test
    public void fastMoveIsDetectedAwayFromQuarterHourWithoutFifteenBars() {
        long end = END + 4 * MarketMomentum.MINUTE;
        List<MarketMomentum.Bar> bars = new ArrayList<>();
        bars.add(new MarketMomentum.Bar(end - 3 * MarketMomentum.MINUTE, 27880, 27887));
        bars.add(new MarketMomentum.Bar(end - 2 * MarketMomentum.MINUTE, 27887, 27891));
        bars.add(new MarketMomentum.Bar(end - MarketMomentum.MINUTE, 27891, 27900));
        bars.add(new MarketMomentum.Bar(end, 27900, 27870));
        MarketMomentum.Reading signal = MarketMomentum.read(bars, end, 3);
        assertEquals(20, signal.points, 0);
        assertTrue(new MarketMomentum.Gate(0, 3).shouldNotify(signal, 20, 3));
        assertNull(MarketMomentum.read(bars, end, 15));
        bars.remove(1);
        assertNull(MarketMomentum.read(bars, end, 3));
        assertFalse(MarketMomentum.validSettings(20, 4, 3));
        assertTrue(MarketMomentum.validSettings(20, 3, 3));
    }

    @Test
    public void acceptsSecondsButDoesNotFillMissingMinutesWithDuplicates() {
        List<MarketMomentum.Bar> bars = candles(25, 3);
        MarketMomentum.Bar latest = bars.remove(14);
        bars.add(new MarketMomentum.Bar(latest.time + 12345, latest.open, latest.close));
        assertNotNull(MarketMomentum.read(bars, END, 3));
        bars.remove(13);
        bars.add(latest);
        assertNull(MarketMomentum.read(bars, END, 3));
    }

    @Test
    public void failureDoesNotConsumeWaveAndShortWindowRearms() {
        MarketMomentum.Gate gate = new MarketMomentum.Gate(0, 3);
        assertTrue(gate.shouldNotify(reading(0, 20), 20, 3));
        assertTrue(gate.shouldNotify(reading(1, 22), 20, 3));
        gate.delivered(reading(1, 22));
        assertFalse(gate.shouldNotify(reading(2, 10), 20, 3));
        assertFalse(gate.shouldNotify(reading(3, 25), 20, 3));
        assertTrue(gate.shouldNotify(reading(4, 25), 20, 3));
    }

    private MarketMomentum.Reading reading(int offset, double points) {
        return new MarketMomentum.Reading(END + offset * MarketMomentum.MINUTE, points, 3);
    }
}
