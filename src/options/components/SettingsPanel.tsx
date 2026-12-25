import React from 'react';

interface Props {
  id: string;
  title: string;
  activeSection: string;
  help?: React.ReactNode;
  children: React.ReactNode;
}

export function SettingsPanel({
  id,
  title,
  activeSection,
  help,
  children,
}: Props) {
  return (
    <section
      className="settings-card"
      id={`panel-${id}`}
      hidden={activeSection !== id}
      aria-labelledby={`heading-${id}`}
    >
      <h2 id={`heading-${id}`}>
        {title}
        {help}
      </h2>
      {children}
    </section>
  );
}
