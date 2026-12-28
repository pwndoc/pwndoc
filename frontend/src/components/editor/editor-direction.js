import { Extension } from '@tiptap/core'

export default Extension.create({
  name: 'textDirection',

  addGlobalAttributes() {
    return [
      {
        types: ['paragraph', 'heading', 'listItem', 'blockquote'],
        attributes: {
          dir: {
            default: null,
            parseHTML: element => {
              const dir = element.getAttribute('dir')
              return dir === 'rtl' || dir === 'ltr' ? dir : null
            },
            renderHTML: attributes => {
              if (attributes.dir === 'rtl' || attributes.dir === 'ltr') {
                return { dir: attributes.dir }
              }
              return {}
            }
          }
        }
      }
    ]
  },

  addCommands() {
    return {
      setTextDirection: (dir) => ({ commands }) => {
        const normalized = dir === 'rtl' || dir === 'ltr' ? dir : null
        return ['paragraph', 'heading', 'listItem', 'blockquote'].some(type =>
          commands.updateAttributes(type, { dir: normalized })
        )
      }
    }
  }
})
