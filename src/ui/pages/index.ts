/** Page registration for the AILN panel. */
import type { Shell } from '../shell.js';
import { buildListPage } from './list.js';
import { buildEditorPage } from './editor.js';
import { buildChatPage } from './chat.js';
import { buildInteractPage } from './interact.js';
import { buildSettingsPage } from './settings.js';
import { buildArchivePage } from './archive.js';
import { buildStoryPage } from './story.js';
import { buildSceneStoryPage } from './scene-story.js';
import { buildSmsPage } from './sms.js';
import { buildTakeoverPage } from './takeover.js';

export function registerPages(shell: Shell): void {
  shell.register('list', buildListPage);
  shell.register('editor', buildEditorPage);
  shell.register('chat', buildChatPage);
  shell.register('interact', buildInteractPage);
  shell.register('settings', buildSettingsPage);
  shell.register('archive', buildArchivePage);
  shell.register('story', buildStoryPage);
  shell.register('scene-story', buildSceneStoryPage);
  shell.register('sms', buildSmsPage);
  shell.register('takeover', buildTakeoverPage);
}
