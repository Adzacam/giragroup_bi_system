import React, { memo } from 'react';

const PageHeader = memo(function PageHeader({ category, title, italicWord, subtitle, description, action }) {
  const displaySubtitle = subtitle || description;

  return (
    <div style={{ marginBottom: '32px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '16px' }}>
        <div>
          {category && (
            <span
              style={{
                fontFamily: 'var(--font-sohne)',
                fontSize: '12.5px',
                fontWeight: 600,
                letterSpacing: '0.3px',
                // Texto con contraste AA en ambos temas (el dorado puro queda en 2,3:1 sobre claro)
                color: 'var(--color-sienna-brown)',
                display: 'block',
                marginBottom: '6px',
              }}
            >
              {category}
            </span>
          )}
          <h1
            className="serif-display"
            style={{
              fontFamily: 'var(--font-signifier)',
              fontWeight: 400,
              fontSize: 'clamp(28px, 3vw, 38px)',
              color: 'var(--color-ink-black)',
              margin: 0,
              lineHeight: 1.2,
            }}
          >
            {title} {italicWord && <span style={{ fontStyle: 'normal' }}>{italicWord}</span>}
          </h1>
          {displaySubtitle && (
            <p
              style={{
                fontFamily: 'var(--font-sohne)',
                fontSize: '14.5px',
                fontWeight: 400,
                color: 'var(--color-slate-gray)',
                marginTop: '8px',
                marginBottom: 0,
                lineHeight: 1.5,
                maxWidth: '720px',
              }}
            >
              {displaySubtitle}
            </p>
          )}
        </div>
        {action && <div>{action}</div>}
      </div>
    </div>
  );
});

export default PageHeader;

