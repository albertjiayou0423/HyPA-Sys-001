import React from 'react';
import { BrowserRouter, Routes, Route } from 'react-router-dom';
import Controller from './pages/Controller';
import Player from './pages/Player';

function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/controller" element={<Controller />} />
        <Route path="/player" element={<Player />} />
        <Route path="/" element={<div className="flex items-center justify-center h-screen space-x-4">
          <a href="/controller" className="px-6 py-3 bg-blue-600 text-white rounded-lg">控制端 (Controller)</a>
          <a href="/player" className="px-6 py-3 bg-green-600 text-white rounded-lg">播放端 (Player)</a>
        </div>} />
      </Routes>
    </BrowserRouter>
  );
}

export default App;
