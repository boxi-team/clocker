// Runs the LightGBM model trained in boxi-winchance: reads its text file and walks the trees. A prediction is the
// sum of one leaf per tree, then the Platt calibration from live_platt.json: p = sigmoid(a * sum + b).

function parseTrees(text) {
    const lines = text.split(/\r?\n/);
    const names = lines.find((l) => l.startsWith('feature_names='))?.slice('feature_names='.length).split(' ');
    const trees = [];
    let tree = null;
    for (const line of lines) {
        if (line === 'end of trees') break;
        if (line.startsWith('Tree=')) { tree = {}; trees.push(tree); continue; }
        const at = line.indexOf('=');
        if (tree && at > 0) tree[line.slice(0, at)] = line.slice(at + 1).split(' ').map(Number);
    }
    for (const t of trees) {
        // Only plain number questions are supported (bit 0 = category, bits 2-3 = "zero means missing").
        if (t.decision_type?.some((d) => (d & 1) !== 0 || ((d >> 2) & 3) === 1)) throw new Error('Unsupported tree split');
        if (!t.leaf_value) throw new Error('Broken model file');
    }
    if (!names || !trees.length) throw new Error('Broken model file');
    return { names, trees };
}

function walk(t, x) {
    if (!t.split_feature?.length) return t.leaf_value[0]; // a tree with a single leaf
    let node = 0;
    while (node >= 0) node = x[t.split_feature[node]] <= t.threshold[node] ? t.left_child[node] : t.right_child[node];
    return t.leaf_value[~node]; // negative numbers are leaves
}

// platt: { a, b, features }. The returned function takes { feature: number } and gives blue's chance (0..1).
function loadModel(text, platt) {
    const { names, trees } = parseTrees(text);
    if (names.join() !== platt.features.join()) throw new Error('Model and calibration list different features');
    return (inputs) => {
        const x = names.map((n) => {
            if (!Number.isFinite(inputs[n])) throw new Error(`Missing input ${n}`);
            return inputs[n];
        });
        const sum = trees.reduce((s, t) => s + walk(t, x), 0);
        return 1 / (1 + Math.exp(-(platt.a * sum + platt.b)));
    };
}

module.exports = { loadModel };
