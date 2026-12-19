import React from 'react';
import { createRoot } from 'react-dom/client';
import { createPortal } from 'react-dom';
import { HashRouter } from 'react-router-dom';
import RoutesComponent from './App';
import { Toaster } from '@/components/ui/sonner';
import './index.css';

const MainApp = () => {
  return (
    <HashRouter>
      <RoutesComponent />
      {createPortal(
        <Toaster
          duration={2100}
          visibleToasts={1}
          position="bottom-center"
          mobileOffset={{ bottom: 104 }}
          offset={104}
        />,
        document.body,
      )}
    </HashRouter>
  );
};

createRoot(document.getElementById('root')!).render(<MainApp />);
