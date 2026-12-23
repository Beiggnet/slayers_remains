import path from 'node:path';

const FORBIDDEN_PACKAGE = /@slayers-remains\/(rules|server)(\/|$)/i;
/** Couvre aussi les chemins absolus du disque, que Vite accepte. */
const FORBIDDEN_FOLDER = /(^|[\\/])(packages[\\/]rules|apps[\\/]server)([\\/]|$)/i;

/** Texte connu à la lecture du code : 'a' ou `a`, mais pas `a${b}`. */
function staticText(node) {
  if (node?.type === 'Literal' && typeof node.value === 'string') return node.value;
  if (node?.type === 'TemplateLiteral' && node.expressions.length === 0) {
    return node.quasis[0].value.cooked;
  }
  return undefined;
}

function isImportMeta(node, property) {
  return (
    node?.type === 'MemberExpression' &&
    node.object.type === 'MetaProperty' &&
    node.property.name === property
  );
}

/**
 * Le front ne charge que ses propres fichiers et des paquets autorisés. Il n'atteint ni le moteur
 * de règles ni le code du serveur, quelle que soit la façon d'écrire l'import.
 */
export default {
  meta: {
    type: 'problem',
    schema: [{ type: 'object', properties: { root: { type: 'string' } }, required: ['root'] }],
    messages: {
      forbidden:
        "Import interdit : « {{source}} ». Le front affiche ce que le serveur envoie, il n'accède ni au moteur de règles ni au code du serveur.",
      outside:
        'Import interdit : « {{source}} » sort de apps/web. Passer par un paquet, comme @slayers-remains/shared.',
      globOptions:
        'Écrire les options de import.meta.glob en toutes lettres, sans « base », qui déplace le dossier de recherche.',
      dynamic: "Écrire le chemin de l'import en toutes lettres, pour qu'il puisse être vérifié.",
    },
  },
  create(context) {
    const { root } = context.options[0];

    function leavesFront(source) {
      if (source.startsWith('/@fs/')) return true;
      // Pour Vite, un chemin qui commence par « / » part de la racine du front.
      const target = source.startsWith('/')
        ? path.join(root, source)
        : path.resolve(path.dirname(context.filename), source);
      const relative = path.relative(root, target);
      return relative.startsWith('..') || path.isAbsolute(relative);
    }

    function check(node) {
      if (!node) return;
      const text = staticText(node);
      if (text === undefined) {
        context.report({ node, messageId: 'dynamic' });
        return;
      }
      const source = text.replace(/^!/, '').replace(/[?#].*$/, '');
      const isPath = /^(\.|\/|[a-zA-Z]:)/.test(source);
      if (FORBIDDEN_PACKAGE.test(source) || FORBIDDEN_FOLDER.test(source)) {
        context.report({ node, messageId: 'forbidden', data: { source } });
      } else if (isPath && leavesFront(source)) {
        context.report({ node, messageId: 'outside', data: { source } });
      }
    }

    /** L'option `base` change le dossier de départ : le motif seul ne suffirait plus à vérifier. */
    function checkGlobOptions(node) {
      if (!node) return;
      const isSafe =
        node.type === 'ObjectExpression' &&
        node.properties.every(
          (property) =>
            property.type === 'Property' &&
            !property.computed &&
            (property.key.name ?? property.key.value) !== 'base',
        );
      if (!isSafe) context.report({ node, messageId: 'globOptions' });
    }

    return {
      ImportDeclaration: (node) => check(node.source),
      ExportAllDeclaration: (node) => check(node.source),
      ExportNamedDeclaration: (node) => check(node.source),
      ImportExpression: (node) => check(node.source),
      TSImportType: (node) => check(node.source),
      TSExternalModuleReference: (node) => check(node.expression),
      CallExpression(node) {
        const [first, options] = node.arguments;
        if (node.callee.type === 'Identifier' && node.callee.name === 'require') check(first);
        if (isImportMeta(node.callee, 'glob')) {
          (first?.type === 'ArrayExpression' ? first.elements : [first]).forEach(check);
          checkGlobOptions(options);
        }
      },
      NewExpression(node) {
        if (node.callee.name === 'URL' && isImportMeta(node.arguments[1], 'url')) {
          check(node.arguments[0]);
        }
      },
    };
  },
};
