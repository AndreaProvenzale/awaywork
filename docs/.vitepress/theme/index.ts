import type { Theme } from 'vitepress'
import DefaultTheme, { VPImage } from 'vitepress/theme'
import { h } from 'vue'
import Install from './Install.vue'
import Mermaid from './Mermaid.vue'
import './custom.css'

export default {
  extends: DefaultTheme,
  Layout: () =>
    h(DefaultTheme.Layout, null, {
      'home-hero-actions-after': () => h(Install),
      'home-features-before': () =>
        h(
          'div',
          { class: 'home-diagram' },
          h(VPImage, {
            image: {
              light: '/brand/hero.svg',
              dark: '/brand/hero-dark.svg',
              alt: 'awaywork takes items from your tracker, runs your agent on each under your rules, and leaves PRs and decisions for you, on your machine, GitHub Actions or a VPS',
            },
          }),
        ),
    }),
  enhanceApp({ app }) {
    app.component('Mermaid', Mermaid)
  },
} satisfies Theme
