var docx = require("docx")
var xml = require("xml")
var htmlparser = require("htmlparser2")
var domutils = require("domutils")
const render = require('dom-serializer').default
const hljs = require('highlight.js');

const RTL_STRONG_RE = /[\u0591-\u07FF\u200F\uFB1D-\uFDFD\uFE70-\uFEFC]/
const LTR_STRONG_RE = /[A-Za-z]/
const TRAILING_NEUTRAL_RE = /^([\s\S]*?)([\s.,;:!?،؛؟)\]}>»"']+)$/

function isRtlLanguage(lang) {
    return typeof lang === 'string' && /^(fa|ar|he|ur)(-|$)/i.test(lang.trim())
}

function getBidiLangTag(lang) {
    if (!lang || typeof lang !== 'string') return 'fa-IR'
    const normalized = lang.trim().toLowerCase()
    if (normalized === 'fa' || normalized.startsWith('fa-')) return 'fa-IR'
    if (normalized === 'ar' || normalized.startsWith('ar-')) return 'ar-SA'
    if (normalized === 'he' || normalized.startsWith('he-')) return 'he-IL'
    if (normalized === 'ur' || normalized.startsWith('ur-')) return 'ur-PK'
    return lang
}

function containsRtl(text) {
    return typeof text === 'string' && RTL_STRONG_RE.test(text)
}

function detectParagraphDir(explicitDir, plainText, defaultDir = 'ltr') {
    if (explicitDir === 'rtl' || explicitDir === 'ltr')
        return explicitDir
    if (typeof plainText === 'string') {
        for (const ch of plainText) {
            if (RTL_STRONG_RE.test(ch)) return 'rtl'
            if (LTR_STRONG_RE.test(ch)) return 'ltr'
        }
    }
    return defaultDir === 'rtl' ? 'rtl' : 'ltr'
}

/**
 * Splits a text node into contiguous RTL / LTR runs so mixed Persian + English
 * text receives explicit <w:rtl/> or <w:rtl w:val="0"/> in OOXML.
 * Trailing neutral punctuation (e.g., '.' after an English word at the end of
 * a Persian sentence) is attached to the paragraph base direction so Word
 * renders it on the visual end of the sentence.
 */
function splitByBidi(text, paragraphIsRtl) {
    const runs = []
    let currentText = ''
    let currentIsRtl = null

    for (const ch of text) {
        let dir = null
        if (RTL_STRONG_RE.test(ch)) dir = true
        else if (LTR_STRONG_RE.test(ch)) dir = false

        if (dir === null) {
            if (currentIsRtl === null) currentIsRtl = paragraphIsRtl
            currentText += ch
        } else if (currentIsRtl === null || dir === currentIsRtl) {
            currentIsRtl = dir
            currentText += ch
        } else {
            runs.push({ text: currentText, isRtl: currentIsRtl })
            currentText = ch
            currentIsRtl = dir
        }
    }
    if (currentText) {
        runs.push({ text: currentText, isRtl: currentIsRtl === null ? paragraphIsRtl : currentIsRtl })
    }

    if (runs.length > 1) {
        const last = runs[runs.length - 1]
        const trailingMatch = last.text.match(TRAILING_NEUTRAL_RE)
        if (trailingMatch && trailingMatch[1] && trailingMatch[2] && last.isRtl !== paragraphIsRtl) {
            last.text = trailingMatch[1]
            runs.push({ text: trailingMatch[2], isRtl: paragraphIsRtl })
        }
    }

    return runs
}

function html2ooxml(html, style = '', options = {}) {
    if (html === '')
        return html
    if (!html.match(/^<.+>/))
        html = `<p>${html}</p>`
    html = html.replace(/<comment.*?>/g, '').replace(/<\/comment>/g, '') // Clean comment tags

    const opts = options && typeof options === 'object' ? options : {}
    const defaultDir = opts.defaultDir === 'rtl' ? 'rtl' : 'ltr'
    const bidiLang = opts.bidiLang || 'fa-IR'
    const csFont = opts.csFont || null

    var doc = new docx.Document({sections:[]});
    var paragraphs = []
    var cBlock = null
    var cRunProperties = {}
    var cParagraphProperties = {}
    var list_state = []
    var list_dir_stack = []
    var blockquote_dir_stack = []
    var inCodeBlock = false
    var inInlineCode = false

    function startBlock(props, attribs, forceCode = false) {
        const explicitDir = (attribs && attribs.dir)
            || list_dir_stack[list_dir_stack.length - 1]
            || blockquote_dir_stack[blockquote_dir_stack.length - 1]
            || null
        cBlock = {
            props: { ...props },
            explicitDir: forceCode ? 'ltr' : (explicitDir === 'rtl' || explicitDir === 'ltr' ? explicitDir : null),
            inCode: forceCode,
            tokens: []
        }
    }

    function flushBlock() {
        if (!cBlock) return

        const rawText = cBlock.tokens
            .filter(t => t.type === 'text')
            .map(t => t.text)
            .join('')

        const hasExplicitRtl = cBlock.explicitDir === 'rtl'
        const hasRtlContent = containsRtl(rawText)
        const dir = cBlock.inCode ? 'ltr' : detectParagraphDir(cBlock.explicitDir, rawText, defaultDir)
        const isRtl = dir === 'rtl'
        const useBidiXml = isRtl || hasExplicitRtl || hasRtlContent || (defaultDir === 'rtl')

        const pProps = { ...cBlock.props }
        if (cBlock.inCode) {
            if (defaultDir === 'rtl') {
                pProps.bidirectional = false
                pProps.alignment = docx.AlignmentType.LEFT
            }
        } else if (isRtl) {
            pProps.bidirectional = true
            if (!pProps.alignment && !pProps.heading) {
                pProps.alignment = docx.AlignmentType.RIGHT
            }
        } else if (useBidiXml && cBlock.explicitDir === 'ltr' && !pProps.alignment) {
            pProps.bidirectional = false
        }

        const p = new docx.Paragraph(pProps)
        for (const token of cBlock.tokens) {
            if (token.type === 'break') {
                p.addChildElement(new docx.Run({ break: 1 }))
                continue
            }
            if (token.type === 'raw') {
                p.addChildElement(token.element)
                continue
            }

            if (cBlock.inCode) {
                p.addChildElement(new docx.TextRun({ ...token.props, text: token.text }))
                continue
            }

            if (token.isCode) {
                const runOpts = { ...token.props, text: token.text }
                if (isRtl) runOpts.rightToLeft = false
                p.addChildElement(new docx.TextRun(runOpts))
                continue
            }

            if (!isRtl) {
                // Pure-LTR paragraph: preserve exact upstream XML output
                p.addChildElement(new docx.TextRun({ ...token.props, text: token.text }))
                continue
            }

            for (const seg of splitByBidi(token.text, true)) {
                const runOpts = {
                    ...token.props,
                    text: seg.text,
                    rightToLeft: seg.isRtl
                }
                if (seg.isRtl) {
                    runOpts.language = { bidirectional: bidiLang }
                    if (csFont) runOpts.font = { cs: csFont }
                    if (runOpts.bold) runOpts.boldComplexScript = true
                    if (runOpts.italics) runOpts.italicsComplexScript = true
                }
                p.addChildElement(new docx.TextRun(runOpts))
            }
        }

        paragraphs.push(p)
        cBlock = null
    }

    var parser = new htmlparser.Parser(
    {
        onopentag(tag, attribs) {
            if (tag === "h1") {
                startBlock({ heading: 'Heading1' }, attribs)
            }
            else if (tag === "h2") {
                startBlock({ heading: 'Heading2' }, attribs)
            }
            else if (tag === "h3") {
                startBlock({ heading: 'Heading3' }, attribs)
            }
            else if (tag === "h4") {
                startBlock({ heading: 'Heading4' }, attribs)
            }
            else if (tag === "h5") {
                startBlock({ heading: 'Heading5' }, attribs)
            }
            else if (tag === "h6") {
                startBlock({ heading: 'Heading6' }, attribs)
            }
            else if (tag === "div" || tag === "p") {
                if (style && typeof style === 'string')
                    cParagraphProperties.style = style
                startBlock(cParagraphProperties, attribs)
            }
            else if (tag === "blockquote") {
                const bDir = attribs && (attribs.dir === 'rtl' || attribs.dir === 'ltr') ? attribs.dir : null
                blockquote_dir_stack.push(bDir)
            }
            else if (tag === "pre") {
                inCodeBlock = true
                startBlock({ style: "Code" }, attribs, true)
            }
            else if (tag === "b" || tag === "strong") {
                cRunProperties.bold = true
            }
            else if (tag === "i" || tag === "em") {
                cRunProperties.italics = true
            }
            else if (tag === "u") {
                cRunProperties.underline = {}
            }
            else if (tag === "strike" || tag === "s") {
                cRunProperties.strike = true
            }
            else if (tag === "mark") {
                var bgColor = attribs["data-color"] || "#ffff25"
                cRunProperties.highlight = getHighlightColor(bgColor)

                // Use text color if set (to handle white or black text depending on background color)
                var color = attribs.style && attribs.style.match(/.+color:.(.+)/)
                if (color && color[1]) cRunProperties.color = getTextColor(color[1])
            }
            else if (tag === "br") {
                if (inCodeBlock) {
                    flushBlock()
                    startBlock({ style: "Code" }, null, true)
                }
                else if (cBlock) {
                    cBlock.tokens.push({ type: 'break' })
                }
            }
            else if (tag === "ul") {
                list_state.push('bullet')
            }
            else if (tag === "ol") {
                list_state.push('number')
            }
            else if (tag === "li") {
                var level = list_state.length - 1
                if (level >= 0 && list_state[level] === 'bullet')
                    cParagraphProperties.bullet = {level: level}
                else if (level >= 0 && list_state[level] === 'number')
                    cParagraphProperties.numbering = {reference: 2, level: level}
                else
                    cParagraphProperties.bullet = {level: 0}
                const liDir = attribs && (attribs.dir === 'rtl' || attribs.dir === 'ltr') ? attribs.dir : null
                list_dir_stack.push(liDir)
            }
            else if (tag === "code") {
                cRunProperties.style = "CodeChar"
                if (!inCodeBlock) inInlineCode = true
            }
            else if (tag === "legend" && attribs && attribs.alt !== "undefined") {
                var label = attribs.label || "Figure"
                startBlock({ style: "Caption", alignment: docx.AlignmentType.CENTER }, attribs)
                cBlock.tokens.push({ type: 'text', text: `${label} `, props: {}, isCode: false })
                cBlock.tokens.push({ type: 'raw', element: new docx.SimpleField(`SEQ ${label}`, '1') })
                cBlock.tokens.push({ type: 'text', text: ` - ${attribs.alt}`, props: {}, isCode: false })
            } else if (tag === "span" && inCodeBlock) {
                var hljsClassName = attribs["class"];

                if (hljsClassName === "hljs-doctag" || hljsClassName === "hljs-keyword" || hljsClassName === "hljs-formula") {
                    cRunProperties.color = "c678dd";
                } else if (hljsClassName === "hljs-section" || hljsClassName === "hljs-name" || hljsClassName === "hljs-selector-tag" || hljsClassName === "hljs-deletion" || hljsClassName === "hljs-subst") {
                    cRunProperties.color = "e06c75";
                } else if (hljsClassName === "hljs-literal") {
                    cRunProperties.color = "56b6c2";
                } else if (hljsClassName === "hljs-string" || hljsClassName === "hljs-regexp" || hljsClassName === "hljs-addition" || hljsClassName === "hljs-attribute") {
                    cRunProperties.color = "98c379";
                } else if (hljsClassName === "hljs-attr" || hljsClassName === "hljs-variable" || hljsClassName === "hljs-template-variable" || hljsClassName === "hljs-type" || hljsClassName === "hljs-selector-class" || hljsClassName === "hljs-selector-attr" || hljsClassName === "hljs-selector-pseudo" || hljsClassName === "hljs-number") {
                    cRunProperties.color = "d19a66";
                } else if (hljsClassName === "hljs-symbol" || hljsClassName === "hljs-bullet" || hljsClassName === "hljs-link" || hljsClassName === "hljs-meta" || hljsClassName === "hljs-selector-id" || hljsClassName === "hljs-title") {
                    cRunProperties.color = "61aeee";
                } else if (hljsClassName === "hljs-built_in" || hljsClassName === "hljs-class_" || hljsClassName === "hljs-class") {
                    cRunProperties.color = "e6c07b";
                } else if (hljsClassName === "hljs-comment" || hljsClassName === "hljs-quote") {
                    cRunProperties.color = "5c6370";
                    cRunProperties.italics = true;
                }
            }
        },

        ontext(text) {
            if (text && cBlock) {
                cBlock.tokens.push({
                    type: 'text',
                    text,
                    props: { ...cRunProperties },
                    isCode: inCodeBlock || inInlineCode
                })
            }
        },

        onclosetag(tag) {
            if (['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'div', 'p', 'pre', 'legend'].includes(tag)) {
                flushBlock()
                cParagraphProperties = {}
                if (tag === 'pre')
                    inCodeBlock = false
            }
            else if (tag === "blockquote") {
                blockquote_dir_stack.pop()
            }
            else if (tag === "li") {
                list_dir_stack.pop()
            }
            else if (tag === "b" || tag === "strong") {
                delete cRunProperties.bold
            }
            else if (tag === "i" || tag === "em") {
                delete cRunProperties.italics
            }
            else if (tag === "u") {
                delete cRunProperties.underline
            }
            else if (tag === "strike" || tag === "s") {
                delete cRunProperties.strike
            }
            else if (tag === "mark") {
                delete cRunProperties.highlight
                delete cRunProperties.color
            }
            else if (tag === "ul" || tag === "ol") {
                list_state.pop()
                if (list_state.length === 0)
                    cParagraphProperties = {}
            }
            else if (tag === "code") {
                delete cRunProperties.style
                inInlineCode = false
            } else if (tag === "span" && inCodeBlock) {
                delete cRunProperties.color
                delete cRunProperties.italics
            }
        },

        onend() {
            doc.addSection({
                children: paragraphs
            })
        }
    }, { decodeEntities: true })

    var htmlObject = htmlparser.parseDocument(html);
    var codeObjects = domutils.getElementsByTagName('code', htmlObject);

    for (let codeIndex = 0; codeIndex < codeObjects.length; codeIndex++) {
        let codeClass = codeObjects[codeIndex].attribs.class
        let codeLanguage = (codeClass && codeClass.split('-')[1]) || 'plaintext'
        let codeText = codeObjects[codeIndex].children[0] ? codeObjects[codeIndex].children[0].data : ''
        codeObjects[codeIndex].children[0] = htmlparser.parseDocument(hljs.highlight(codeText, {language: codeLanguage}).value);
    }

    // For multiline code blocks
    html = render(htmlObject).replace(/\n/g, '<br>')
    parser.write(html)
    parser.end()

    var prepXml = doc.documentWrapper.document.body.prepForXml({ stack: [] })
    var filteredXml = prepXml["w:body"].filter(e => {return e && Object.keys(e)[0] === "w:p"})
    var dataXml = xml(filteredXml)
    dataXml = dataXml.replace(/w:numId w:val="{2-0}"/g, 'w:numId w:val="2"') // Replace numbering to have correct value

    return dataXml
        
}

html2ooxml.isRtlLanguage = isRtlLanguage
html2ooxml.getBidiLangTag = getBidiLangTag
html2ooxml.detectParagraphDir = detectParagraphDir
html2ooxml.splitByBidi = splitByBidi
html2ooxml.containsRtl = containsRtl

module.exports = html2ooxml

function getHighlightColor(hexColor) {
// <xsd:simpleType name="ST_HighlightColor">
//     <xsd:restriction base="xsd:string">
//         <xsd:enumeration value="yellow"/>
//         <xsd:enumeration value="green"/>
//         <xsd:enumeration value="cyan"/>
//         <xsd:enumeration value="magenta"/>
//         <xsd:enumeration value="blue"/>

//         <xsd:enumeration value="red"/>
//         <xsd:enumeration value="darkBlue"/>
//         <xsd:enumeration value="darkCyan"/>
//         <xsd:enumeration value="darkGreen"/>
//         <xsd:enumeration value="darkMagenta"/>

//         <xsd:enumeration value="darkRed"/>
//         <xsd:enumeration value="darkYellow"/>
//         <xsd:enumeration value="darkGray"/>
//         <xsd:enumeration value="lightGray"/>
//         <xsd:enumeration value="black"/>

//         <xsd:enumeration value="white"/>
//         <xsd:enumeration value="none"/>
//     </xsd:restriction>
// </xsd:simpleType>

    var colors = {
        '#ffff25': 'yellow',
        '#00ff41': 'green',
        '#00ffff': 'cyan',
        '#ff00f9': 'magenta',
        '#0005fd': 'blue',
        '#ff0000': 'red',
        '#000177': 'darkBlue',
        '#00807a': 'darkCyan',
        '#008021': 'darkGreen',
        '#8e0075': 'darkMagenta',
        '#8f0000': 'darkRed',
        '#817d0c': 'darkYellow',
        '#807d78': 'darkGray',
        '#c4c1bb': 'lightGray',
        '#000000': 'black'
    }
    return colors[hexColor] || "yellow"
}

function getTextColor(color) {
    var regex = /^#[0-9a-fA-F]{6}$/
    if (regex.test(color))
        return color.substring(1,7)
    
    return "000000" 
}
