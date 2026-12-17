/**
 * The Setup hub.
 *
 * Five links rather than five tabs: the bottom bar has room for the things used
 * daily, and setup is not one of them.
 */

import { Link } from 'react-router-dom';
import { Screen } from '../../ui/Screen';
import { IconTile } from '../../ui/icons';
import { Panel } from '../../ui/Panel';
import type { ReactNode } from 'react';

type Section = { readonly to: string; readonly icon: Parameters<typeof IconTile>[0]['name']; readonly label: string; readonly blurb: string };

/**
 * Grouped into panels (17 Dec): each panel is one kind of setting, so what a
 * link is for reads from the box it sits in, not only from its own line.
 */
const GROUPS: readonly { readonly title: string; readonly description: string; readonly sections: readonly Section[] }[] = [
  {
    title: 'Prices',
    description: 'What a job is charged. Without these, a job can’t be priced.',
    sections: [
      { to: 'groups', icon: 'people', label: 'Client groups', blurb: 'How you group clients for pricing' },
      { to: 'rates', icon: 'tag', label: 'Rate card', blurb: 'Per-head and flat prices for each client group' },
    ],
  },
  {
    title: 'People and places',
    description: 'Who you cook for, where, and where you shop.',
    sections: [
      { to: 'customers', icon: 'people', label: 'Customers', blurb: 'Who you cook for, and their client group' },
      { to: 'properties', icon: 'home', label: 'Properties', blurb: 'Venues, access notes and facilities' },
      { to: 'suppliers', icon: 'truck', label: 'Suppliers', blurb: 'Used to group the shopping list' },
    ],
  },
  {
    title: 'Your kitchen',
    description: 'Your dishes and how you serve them.',
    sections: [
      { to: '/library/ingredients', icon: 'cart', label: 'Ingredients', blurb: 'Three units, pack size and price' },
      { to: '/library/recipes', icon: 'library', label: 'Recipes', blurb: 'Yields, components and sub-recipes' },
      { to: 'menus', icon: 'menu', label: 'Saved menus', blurb: 'Your usual dishes for a service type — your BBQ' },
      { to: 'templates', icon: 'box', label: 'Service templates', blurb: 'What to pack for each service type' },
    ],
  },
  {
    title: 'Your data',
    description: 'A copy of everything, kept safe.',
    sections: [
      { to: 'backup', icon: 'cloud', label: 'Backup', blurb: 'Save everything to a file, restore it, or start again' },
    ],
  },
];

export function Setup(): ReactNode {
  return (
    <Screen
      title="Setup"
      icon="settings"
      description="Customers, properties, suppliers, rates and backups."
    >
      {GROUPS.map((g) => (
        <Panel key={g.title} title={g.title} description={g.description}>
          <ul className="records">
            {g.sections.map((s) => (
              <li key={s.to}>
                <Link to={s.to} className="record tap">
                  <span className="record-row">
                    <IconTile name={s.icon} />
                    <span className="record-body">
                      <strong>{s.label}</strong>
                      <span className="muted">{s.blurb}</span>
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </Panel>
      ))}
    </Screen>
  );
}
