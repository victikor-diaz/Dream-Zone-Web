// Lo que los scripts de cada página se comparten por window.
import type * as Leaflet from 'leaflet';
import type { PublicUser, SiteZone } from '../lib/types.ts';
import type { PhotoApi } from './photo.ts';
import type { ProgressApi } from './progress.ts';

declare global {
  // Formulario cuyos campos se leen por su nombre.
  interface FieldsForm extends HTMLFormElement {
    readonly elements: HTMLFormControlsCollection & Record<string, HTMLInputElement>;
  }

  // Avisos entre los dos scripts de la curaduría.
  interface WindowEventMap {
    'dz:admin': CustomEvent<{ user: PublicUser }>;
    'dz:zones': CustomEvent<SiteZone[]>;
  }

  interface Window {
    DZProgress: ProgressApi;
    DZPhoto: PhotoApi;
    // La curaduría: quién entró, para admin-modules.ts.
    DZ_ADMIN_USER?: PublicUser;
    // Leaflet se carga aparte, solo cuando se abre el mapa.
    L: typeof Leaflet;
  }
}
