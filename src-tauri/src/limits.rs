//! Ochrona przed plikami, których odwołania tworzą pętlę albo rosną wykładniczo.

use std::collections::HashMap;

#[derive(Default)]
pub struct Node {
    /// Koszt własny, na przykład długość tekstu.
    pub cost: usize,
    /// Wywoływany element i głębokość, na której stoi wywołanie.
    pub calls: Vec<(String, usize)>,
}

/// Czy rozwinięcie każdego elementu mieści się w podanej głębokości i koszcie. Pętla nigdy się nie mieści.
pub fn bounded(nodes: &HashMap<String, Node>, height: usize, cost: usize) -> bool {
    let mut done = HashMap::new();
    nodes
        .keys()
        .all(|k| visit(k, nodes, &mut done, 0, height, cost).is_some())
}

fn visit<'a>(
    key: &'a str,
    nodes: &'a HashMap<String, Node>,
    done: &mut HashMap<&'a str, (usize, usize)>,
    level: usize,
    max_height: usize,
    max_cost: usize,
) -> Option<(usize, usize)> {
    if let Some(r) = done.get(key) {
        return Some(*r);
    }
    let Some(node) = nodes.get(key) else {
        return Some((1, 1));
    };
    if level > max_height {
        return None;
    }
    let (mut height, mut cost) = (1, node.cost + 1);
    for (to, depth) in &node.calls {
        let (h, c) = visit(to, nodes, done, level + 1, max_height, max_cost)?;
        height = height.max(h + depth.max(&1));
        cost = cost.saturating_add(c);
    }
    if height > max_height || cost > max_cost {
        return None;
    }
    done.insert(key, (height, cost));
    Some((height, cost))
}
