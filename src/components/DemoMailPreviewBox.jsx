import React from 'react';
import { Link } from 'react-router-dom';
import { ExternalLink, KeyRound } from 'lucide-react';

function toLocalRoutePath(urlStr) {
  try {
    const parsed = new URL(urlStr);
    return `${parsed.pathname}${parsed.search}`;
  } catch {
    return urlStr;
  }
}

export function DemoMailPreviewBox({
  previewUrl,
  directActionUrl,
  etherealLabel = 'Open Email in Ethereal Inbox',
  localActionLabel = 'Open Action Link',
}) {
  if (!previewUrl && !directActionUrl) return null;

  return (
    <div
      style={{
        padding: 14,
        borderRadius: 10,
        background: '#eff6ff',
        border: '1px solid #bfdbfe',
        display: 'grid',
        gap: 10,
        marginBottom: 14,
      }}
    >
      {previewUrl ? (
        <>
          <div style={{ fontSize: '0.85rem', color: '#1e3a8a', fontWeight: 600 }}>
            Local test inbox mode (Gmail SMTP is not configured in Admin yet):
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {directActionUrl && (
              <Link
                to={toLocalRoutePath(directActionUrl)}
                className="btn btn-primary btn-sm"
                style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
              >
                <KeyRound size={14} />
                {localActionLabel}
              </Link>
            )}
            <a
              href={previewUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-secondary btn-sm"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
            >
              <ExternalLink size={14} />
              {etherealLabel}
            </a>
          </div>
          <div style={{ fontSize: '0.78rem', color: '#1e40af' }}>
            Note: Ethereal&apos;s preview iframe may block localhost buttons, so click{' '}
            <strong>{localActionLabel}</strong> directly — or save your sender Gmail + App
            Password in <strong>/admin → Email (Gmail SMTP)</strong> to deliver straight to
            users&apos; Gmail inboxes.
          </div>
        </>
      ) : (
        <>
          <div style={{ fontSize: '0.85rem', color: '#1e3a8a', fontWeight: 600 }}>
            Offline Local Demo Mode (external SMTP unreachable):
          </div>
          <div>
            <Link
              to={toLocalRoutePath(directActionUrl)}
              className="btn btn-primary btn-sm"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
            >
              <KeyRound size={14} />
              {localActionLabel}
            </Link>
          </div>
        </>
      )}
    </div>
  );
}
