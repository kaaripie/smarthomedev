import React from 'react';
import { BodyS, Button, H4 } from '@salutejs/sdds-serv';
import './error-boundary.css';

const TEXT = {
  page: {
    title: 'Раздел не удалось показать',
    hint: 'Остальной кабинет работает. Обновите раздел; если ошибка повторится, сообщите в поддержку.',
    retry: 'Обновить раздел',
  },
  dialog: {
    title: 'Окно не удалось показать',
    hint: 'Несохранённые данные этого окна потеряны. Закройте окно и откройте его снова.',
    retry: 'Закрыть окно',
  },
};

/**
 * Граница ошибок рендера: падение страницы или модалки не уносит весь кабинет.
 * Причину не исправляет – ошибка уходит в console.error (и в будущий сбор ошибок фронтенда).
 * scope="dialog" – запасной экран внутри модалки с кнопкой закрытия (onReset = onClose);
 * scope="page" – запасной экран в области раздела; сброс по onReset или по смене key.
 */
export class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
    this.reset = this.reset.bind(this);
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    console.error('[cabinet] render error in ' + (this.props.scope || 'page'), error, info);
  }

  reset() {
    this.setState({ error: null });
    this.props.onReset?.();
  }

  render() {
    if (!this.state.error) return this.props.children;
    const text = TEXT[this.props.scope === 'dialog' ? 'dialog' : 'page'];
    return (
      <section className="cab-error-boundary" role="alert" data-error-boundary={this.props.scope}>
        <H4 as="h2">{text.title}</H4>
        <BodyS>{text.hint}</BodyS>
        <div>
          <Button size="s" view="secondary" text={text.retry} onClick={this.reset} />
        </div>
      </section>
    );
  }
}
