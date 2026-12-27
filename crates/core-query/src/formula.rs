//! Safe, zero-eval recursive-descent formula evaluator for `.ydbase.yaml` Formula properties.
//!
//! Supported syntax:
//! - Field references: `{field}` (number, checkbox -> 1/0, text, date, null)
//! - Literals: `42`, `3.14`, `"text"`, `true`, `false`
//! - Operators: `+`, `-`, `*`, `/`, unary `-`, comparisons `==`, `!=`, `>`, `>=`, `<`, `<=`
//! - Functions: `if(cond, a, b)`, `round(x)`, `abs(x)`, `min(a, b)`, `max(a, b)`, `len(x)`
//! - Division by zero, non-finite floats, or invalid expressions safely yield `PropertyValue::Null`.

use std::collections::BTreeMap;

use core_model::PropertyValue;

const MAX_DEPTH: usize = 32;

#[derive(Debug, Clone, PartialEq)]
enum Val {
    Num(f64),
    Bool(bool),
    Str(String),
    Null,
}

impl Val {
    fn from_prop(p: Option<&PropertyValue>) -> Self {
        match p {
            Some(PropertyValue::Number(n)) if n.is_finite() => Self::Num(*n),
            Some(PropertyValue::Bool(b)) => Self::Bool(*b),
            Some(PropertyValue::Text(s))
            | Some(PropertyValue::Date(s))
            | Some(PropertyValue::Url(s)) => Self::Str(s.clone()),
            Some(PropertyValue::List(v)) | Some(PropertyValue::Relation(v)) => {
                Self::Num(v.len() as f64)
            }
            _ => Self::Null,
        }
    }

    fn into_prop(self) -> PropertyValue {
        match self {
            Self::Num(n) if n.is_finite() => PropertyValue::Number(n),
            Self::Bool(b) => PropertyValue::Bool(b),
            Self::Str(s) => PropertyValue::Text(s),
            _ => PropertyValue::Null,
        }
    }

    fn as_num(&self) -> Option<f64> {
        match self {
            Self::Num(n) => n.is_finite().then_some(*n),
            Self::Bool(b) => Some(if *b { 1.0 } else { 0.0 }),
            Self::Str(s) => s.trim().parse::<f64>().ok().filter(|n| n.is_finite()),
            Self::Null => None,
        }
    }

    fn as_bool(&self) -> bool {
        match self {
            Self::Bool(b) => *b,
            Self::Num(n) => *n != 0.0 && n.is_finite(),
            Self::Str(s) => !s.is_empty(),
            Self::Null => false,
        }
    }

    fn as_len(&self) -> f64 {
        match self {
            Self::Str(s) => s.chars().count() as f64,
            Self::Num(n) => *n,
            Self::Bool(b) => {
                if *b {
                    1.0
                } else {
                    0.0
                }
            }
            Self::Null => 0.0,
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
enum Tok {
    Num(f64),
    Str(String),
    Field(String),
    Ident(String),
    Plus,
    Minus,
    Star,
    Slash,
    LParen,
    RParen,
    Comma,
    EqEq,
    NotEq,
    Gt,
    Gte,
    Lt,
    Lte,
}

fn tokenize(src: &str) -> Result<Vec<Tok>, String> {
    let mut out = Vec::new();
    let chars: Vec<char> = src.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        let ch = chars[i];
        if ch.is_whitespace() {
            i += 1;
            continue;
        }
        match ch {
            '+' => {
                out.push(Tok::Plus);
                i += 1;
            }
            '-' => {
                out.push(Tok::Minus);
                i += 1;
            }
            '*' => {
                out.push(Tok::Star);
                i += 1;
            }
            '/' => {
                out.push(Tok::Slash);
                i += 1;
            }
            '(' => {
                out.push(Tok::LParen);
                i += 1;
            }
            ')' => {
                out.push(Tok::RParen);
                i += 1;
            }
            ',' => {
                out.push(Tok::Comma);
                i += 1;
            }
            '=' if chars.get(i + 1) == Some(&'=') => {
                out.push(Tok::EqEq);
                i += 2;
            }
            '!' if chars.get(i + 1) == Some(&'=') => {
                out.push(Tok::NotEq);
                i += 2;
            }
            '>' if chars.get(i + 1) == Some(&'=') => {
                out.push(Tok::Gte);
                i += 2;
            }
            '>' => {
                out.push(Tok::Gt);
                i += 1;
            }
            '<' if chars.get(i + 1) == Some(&'=') => {
                out.push(Tok::Lte);
                i += 2;
            }
            '<' => {
                out.push(Tok::Lt);
                i += 1;
            }
            '{' => {
                let start = i + 1;
                i += 1;
                while i < chars.len() && chars[i] != '}' {
                    i += 1;
                }
                if i >= chars.len() {
                    return Err("unclosed `{field}` reference".into());
                }
                let name: String = chars[start..i].iter().collect();
                out.push(Tok::Field(name.trim().to_string()));
                i += 1;
            }
            '"' | '\'' => {
                let quote = ch;
                i += 1;
                let mut s = String::new();
                while i < chars.len() && chars[i] != quote {
                    if chars[i] == '\\' && i + 1 < chars.len() {
                        i += 1;
                    }
                    s.push(chars[i]);
                    i += 1;
                }
                if i >= chars.len() {
                    return Err("unclosed string literal".into());
                }
                out.push(Tok::Str(s));
                i += 1;
            }
            c if c.is_ascii_digit() || c == '.' => {
                let start = i;
                while i < chars.len() && (chars[i].is_ascii_digit() || chars[i] == '.') {
                    i += 1;
                }
                let s: String = chars[start..i].iter().collect();
                let n = s
                    .parse::<f64>()
                    .map_err(|_| format!("invalid number `{s}`"))?;
                out.push(Tok::Num(n));
            }
            c if c.is_ascii_alphabetic() || c == '_' => {
                let start = i;
                while i < chars.len() && (chars[i].is_ascii_alphanumeric() || chars[i] == '_') {
                    i += 1;
                }
                let ident: String = chars[start..i].iter().collect();
                out.push(Tok::Ident(ident));
            }
            other => return Err(format!("unexpected character `{other}`")),
        }
    }
    Ok(out)
}

struct Parser<'a> {
    toks: &'a [Tok],
    pos: usize,
    row: &'a BTreeMap<String, PropertyValue>,
    title: &'a str,
}

impl<'a> Parser<'a> {
    fn peek(&self) -> Option<&Tok> {
        self.toks.get(self.pos)
    }

    fn next(&mut self) -> Option<Tok> {
        let t = self.toks.get(self.pos).cloned();
        if t.is_some() {
            self.pos += 1;
        }
        t
    }

    fn parse_cmp(&mut self, depth: usize) -> Result<Val, String> {
        if depth > MAX_DEPTH {
            return Err("expression nesting limit exceeded".into());
        }
        let left = self.parse_add(depth + 1)?;
        let op = match self.peek() {
            Some(Tok::EqEq | Tok::NotEq | Tok::Gt | Tok::Gte | Tok::Lt | Tok::Lte) => {
                self.next().unwrap()
            }
            _ => return Ok(left),
        };
        let right = self.parse_add(depth + 1)?;
        let res = match op {
            Tok::EqEq => match (&left, &right) {
                (Val::Num(a), Val::Num(b)) => (a - b).abs() < 1e-9,
                (Val::Bool(a), Val::Bool(b)) => a == b,
                (Val::Str(a), Val::Str(b)) => a == b,
                (Val::Null, Val::Null) => true,
                _ => false,
            },
            Tok::NotEq => match (&left, &right) {
                (Val::Num(a), Val::Num(b)) => (a - b).abs() >= 1e-9,
                (Val::Bool(a), Val::Bool(b)) => a != b,
                (Val::Str(a), Val::Str(b)) => a != b,
                (Val::Null, Val::Null) => false,
                _ => true,
            },
            Tok::Gt => matches!((left.as_num(), right.as_num()), (Some(a), Some(b)) if a > b),
            Tok::Gte => matches!((left.as_num(), right.as_num()), (Some(a), Some(b)) if a >= b),
            Tok::Lt => matches!((left.as_num(), right.as_num()), (Some(a), Some(b)) if a < b),
            Tok::Lte => matches!((left.as_num(), right.as_num()), (Some(a), Some(b)) if a <= b),
            _ => false,
        };
        Ok(Val::Bool(res))
    }

    fn parse_add(&mut self, depth: usize) -> Result<Val, String> {
        let mut left = self.parse_mul(depth + 1)?;
        loop {
            match self.peek() {
                Some(Tok::Plus) => {
                    self.next();
                    let right = self.parse_mul(depth + 1)?;
                    left = match (&left, &right) {
                        (Val::Str(a), Val::Str(b)) => Val::Str(format!("{a}{b}")),
                        _ => match (left.as_num(), right.as_num()) {
                            (Some(a), Some(b)) => Val::Num(a + b),
                            _ => Val::Null,
                        },
                    };
                }
                Some(Tok::Minus) => {
                    self.next();
                    let right = self.parse_mul(depth + 1)?;
                    left = match (left.as_num(), right.as_num()) {
                        (Some(a), Some(b)) => Val::Num(a - b),
                        _ => Val::Null,
                    };
                }
                _ => break,
            }
        }
        Ok(left)
    }

    fn parse_mul(&mut self, depth: usize) -> Result<Val, String> {
        let mut left = self.parse_unary(depth + 1)?;
        loop {
            match self.peek() {
                Some(Tok::Star) => {
                    self.next();
                    let right = self.parse_unary(depth + 1)?;
                    left = match (left.as_num(), right.as_num()) {
                        (Some(a), Some(b)) => Val::Num(a * b),
                        _ => Val::Null,
                    };
                }
                Some(Tok::Slash) => {
                    self.next();
                    let right = self.parse_unary(depth + 1)?;
                    left = match (left.as_num(), right.as_num()) {
                        (Some(a), Some(b)) if b.abs() > 1e-12 => {
                            let v = a / b;
                            if v.is_finite() {
                                Val::Num(v)
                            } else {
                                Val::Null
                            }
                        }
                        _ => Val::Null,
                    };
                }
                _ => break,
            }
        }
        Ok(left)
    }

    fn parse_unary(&mut self, depth: usize) -> Result<Val, String> {
        if depth > MAX_DEPTH {
            return Err("expression nesting limit exceeded".into());
        }
        if matches!(self.peek(), Some(Tok::Minus)) {
            self.next();
            let v = self.parse_unary(depth + 1)?;
            return Ok(v.as_num().map_or(Val::Null, |n| Val::Num(-n)));
        }
        self.parse_primary(depth + 1)
    }

    fn parse_primary(&mut self, depth: usize) -> Result<Val, String> {
        if depth > MAX_DEPTH {
            return Err("expression nesting limit exceeded".into());
        }
        match self.next() {
            Some(Tok::Num(n)) => Ok(Val::Num(n)),
            Some(Tok::Str(s)) => Ok(Val::Str(s)),
            Some(Tok::Field(name)) => {
                if name == "title" {
                    Ok(Val::Str(self.title.to_string()))
                } else {
                    Ok(Val::from_prop(self.row.get(&name)))
                }
            }
            Some(Tok::Ident(ident)) => {
                let lower = ident.to_ascii_lowercase();
                if lower == "true" {
                    return Ok(Val::Bool(true));
                }
                if lower == "false" {
                    return Ok(Val::Bool(false));
                }
                if !matches!(self.peek(), Some(Tok::LParen)) {
                    return Err(format!("unknown identifier `{ident}`"));
                }
                self.next(); // consume `(`
                let mut args = Vec::new();
                if !matches!(self.peek(), Some(Tok::RParen)) {
                    loop {
                        args.push(self.parse_cmp(depth + 1)?);
                        if matches!(self.peek(), Some(Tok::Comma)) {
                            self.next();
                        } else {
                            break;
                        }
                    }
                }
                if !matches!(self.next(), Some(Tok::RParen)) {
                    return Err(format!("unclosed call to `{ident}`"));
                }
                Ok(eval_fn(&lower, &args))
            }
            Some(Tok::LParen) => {
                let v = self.parse_cmp(depth + 1)?;
                if !matches!(self.next(), Some(Tok::RParen)) {
                    return Err("unclosed `(`".into());
                }
                Ok(v)
            }
            other => Err(format!("unexpected token {other:?}")),
        }
    }
}

fn eval_fn(name: &str, args: &[Val]) -> Val {
    match name {
        "if" => {
            if args.len() != 3 {
                return Val::Null;
            }
            if args[0].as_bool() {
                args[1].clone()
            } else {
                args[2].clone()
            }
        }
        "round" => args
            .first()
            .and_then(Val::as_num)
            .map_or(Val::Null, |n| Val::Num(n.round())),
        "abs" => args
            .first()
            .and_then(Val::as_num)
            .map_or(Val::Null, |n| Val::Num(n.abs())),
        "min" => {
            let nums: Vec<f64> = args.iter().filter_map(Val::as_num).collect();
            nums.into_iter()
                .reduce(f64::min)
                .map_or(Val::Null, Val::Num)
        }
        "max" => {
            let nums: Vec<f64> = args.iter().filter_map(Val::as_num).collect();
            nums.into_iter()
                .reduce(f64::max)
                .map_or(Val::Null, Val::Num)
        }
        "len" => args.first().map_or(Val::Null, |v| Val::Num(v.as_len())),
        _ => Val::Null,
    }
}

/// Evaluates a formula string against a database row. Never panics; returns `Null` on error.
pub fn eval_formula(
    expr: &str,
    title: &str,
    row: &BTreeMap<String, PropertyValue>,
) -> PropertyValue {
    let Ok(toks) = tokenize(expr) else {
        return PropertyValue::Null;
    };
    if toks.is_empty() {
        return PropertyValue::Null;
    }
    let mut parser = Parser {
        toks: &toks,
        pos: 0,
        row,
        title,
    };
    match parser.parse_cmp(0) {
        Ok(val) if parser.pos == toks.len() => val.into_prop(),
        _ => PropertyValue::Null,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn evaluates_arithmetic_conditionals_and_guards_div_by_zero() {
        let mut row = BTreeMap::new();
        row.insert("price".into(), PropertyValue::Number(12.5));
        row.insert("qty".into(), PropertyValue::Number(4.0));
        row.insert("done".into(), PropertyValue::Bool(true));
        row.insert("zero".into(), PropertyValue::Number(0.0));

        assert_eq!(
            eval_formula("{price} * {qty}", "Item", &row),
            PropertyValue::Number(50.0)
        );
        assert_eq!(
            eval_formula("if({done}, 100, 0)", "Item", &row),
            PropertyValue::Number(100.0)
        );
        assert_eq!(
            eval_formula("{price} / {zero}", "Item", &row),
            PropertyValue::Null
        );
        assert_eq!(
            eval_formula("round({price} * 1.1)", "Item", &row),
            PropertyValue::Number(14.0)
        );
        assert_eq!(
            eval_formula("len({title})", "Item", &row),
            PropertyValue::Number(4.0)
        );
        // Deep nesting never overflows stack.
        let deep = format!("{}1{}", "(".repeat(80), ")".repeat(80));
        assert_eq!(eval_formula(&deep, "Item", &row), PropertyValue::Null);
    }
}
