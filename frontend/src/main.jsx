import React from 'react';
import ReactDOM from 'react-dom/client';
import { MantineProvider, createTheme } from '@mantine/core';
import '@mantine/core/styles.css';
import './index.css';
import './App.css';
import App from './App.jsx';

const theme = createTheme({
  fontFamily: 'system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif',
  headings: { fontFamily: 'inherit' },
  primaryColor: 'blue',
  defaultRadius: 'md',
  components: {
    Button: { defaultProps: { variant: 'filled' } },
    Modal: { defaultProps: { closeButtonProps: { 'aria-label': '关闭' }, radius: 'lg' } },
  },
});

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <MantineProvider theme={theme} forceColorScheme="dark">
      <App />
    </MantineProvider>
  </React.StrictMode>,
);
