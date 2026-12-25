import React, { useEffect } from 'react';
import { Route, Routes, useNavigate } from 'react-router-dom';

import ReviewPage from './pages/ReviewPage';
import ReplayPage from './pages/ReplayPage';
import SyncPage from './pages/SyncPage';
import { SyncProvider } from './lib/SyncProvider';
import { JournalProvider } from './lib/JournalProvider';
import { WakeNotesProvider } from './lib/WakeNotesProvider';
import { TradeSourceProvider } from './lib/tradeSource';
import Layout from './components/Layout';
import WakeSplash from './components/WakeSplash';
import NotFound from './pages/NotFound/NotFound';
import DashboardPage from './pages/DashboardPage/DashboardPage';
import TradesPage from './pages/TradesPage/TradesPage';
import TradeFormPage from './pages/TradeFormPage/TradeFormPage';
import TradeDetailPage from './pages/TradeDetailPage/TradeDetailPage';
import AnalysisPage from './pages/AnalysisPage/AnalysisPage';
import PositionSizingPage from './pages/PositionSizingPage/PositionSizingPage';
import SettingsPage from './pages/SettingsPage/SettingsPage';
import WakeNotesPage from './pages/WakeNotesPage';
import VolatilityPage from './pages/VolatilityPage';
import { marketAlerts, marketAlertsSupported } from './lib/marketAlerts';

function MarketAlertRoute() {
  const navigate = useNavigate();
  useEffect(() => {
    if (!marketAlertsSupported) return;
    let mounted = true;
    const open = () => {
      void marketAlerts.consumeOpen().then((result) => {
        if (mounted && result.open) navigate('/volatility');
      }).catch(() => {});
    };
    window.addEventListener('market-alert-open', open);
    open();
    return () => {
      mounted = false;
      window.removeEventListener('market-alert-open', open);
    };
  }, [navigate]);
  return null;
}

const RoutesComponent = () => {
  return (
    <TradeSourceProvider>
      <JournalProvider>
        <SyncProvider>
          <WakeNotesProvider>
            <WakeSplash />
            <MarketAlertRoute />
            <Routes>
              <Route element={<Layout />}>
                <Route path="/wake-notes" element={<WakeNotesPage />} />
                <Route path="/review" element={<ReviewPage />} />
                <Route path="/replay" element={<ReplayPage />} />
                <Route path="/sync" element={<SyncPage />} />
                <Route index element={<DashboardPage />} />
                <Route path="/trades" element={<TradesPage />} />
                <Route path="/trades/new" element={<TradeFormPage />} />
                <Route path="/trades/:id/edit" element={<TradeFormPage />} />
                <Route path="/trades/:id" element={<TradeDetailPage />} />
                <Route path="/analysis" element={<AnalysisPage />} />
                <Route path="/volatility" element={<VolatilityPage />} />
                <Route
                  path="/position-sizing"
                  element={<PositionSizingPage />}
                />
                <Route path="/settings" element={<SettingsPage />} />
              </Route>
              <Route path="*" element={<NotFound />} />
            </Routes>
          </WakeNotesProvider>
        </SyncProvider>
      </JournalProvider>
    </TradeSourceProvider>
  );
};

export default RoutesComponent;
