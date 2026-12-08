import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Button, BodyL } from '@salutejs/sdds-serv';
import '@salutejs/sdds-themes/css/sdds_serv__light.css';
import './styles.css';

function App() {
  const [clicks, setClicks] = useState(0);
  return (
    <main>
      <header>
        <p>Умные квартиры · техническая проверка</p>
        <h1>Настоящие компоненты SDDS Serv</h1>
      </header>
      <section aria-labelledby="test-title">
        <h2 id="test-title">Проверка библиотеки и темы</h2>
        <BodyL>Это отдельный проверочный экран. Функции прототипа v8.12 пока не перенесены.</BodyL>
        <div className="actions">
          <Button text="Проверить кнопку" onClick={() => setClicks(value => value + 1)} />
          <Button text="Недоступное действие" disabled />
        </div>
        <p role="status" aria-live="polite">Нажатий: {clicks}</p>
      </section>
      <section>
        <h2>Что проверяем</h2>
        <ul>
          <li>Установка React и SDDS Serv без обхода конфликтов зависимостей.</li>
          <li>Импорт настоящих компонентов и светлой темы.</li>
          <li>Сборка браузерного приложения и интерактивность кнопки.</li>
        </ul>
        <p>Бекенд и реальные данные не используются. Шрифты загружаются с CDN Сбера; сборка не полностью автономная.</p>
      </section>
    </main>
  );
}

createRoot(document.getElementById('root')).render(<App />);
