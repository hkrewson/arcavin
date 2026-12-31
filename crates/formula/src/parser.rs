use crate::*;
#[derive(Clone, Debug)]
enum Token {
    Number(String),
    Ref(String),
    Plus,
    Minus,
    Star,
    Slash,
    Left,
    Right,
    Comma,
    Round,
    Call(Function),
    Compare(Operator),
    End,
}
struct Parser<'a> {
    tokens: Vec<(Token, usize)>,
    pos: usize,
    nodes: usize,
    symbols: &'a [Symbol],
}
fn error(code: &'static str, message: &'static str, offset: usize) -> CompileError {
    CompileError {
        code,
        message,
        offset,
    }
}
pub fn compile(source: &str, symbols: &[Symbol]) -> Result<Expr, CompileError> {
    if source.len() > 4096 {
        return Err(error("limit", "Expressions are limited to 4096 bytes.", 0));
    }
    let mut tokens = vec![];
    let mut chars = source.char_indices().peekable();
    while let Some((offset, c)) = chars.next() {
        if c.is_whitespace() {
            continue;
        }
        let token = match c {
            '=' => Token::Compare(Operator::Equal),
            '<' | '>' | '!' => {
                let eq = chars.next_if(|(_, x)| *x == '=').is_some();
                Token::Compare(match (c, eq) {
                    ('<', true) => Operator::LessEqual,
                    ('<', false) => Operator::Less,
                    ('>', true) => Operator::GreaterEqual,
                    ('>', false) => Operator::Greater,
                    ('!', true) => Operator::NotEqual,
                    _ => return Err(error("syntax", "Use != for inequality.", offset)),
                })
            }
            '+' => Token::Plus,
            '-' => Token::Minus,
            '*' => Token::Star,
            '/' => Token::Slash,
            '(' => Token::Left,
            ')' => Token::Right,
            ',' => Token::Comma,
            '{' | '$' => {
                let mut label = String::new();
                if c == '$' {
                    label.push(c);
                    let mut found = false;
                    for (_, x) in chars.by_ref() {
                        label.push(x);
                        if x == '{' {
                            found = true;
                            break;
                        }
                        if label.len() > 12 {
                            break;
                        }
                    }
                    if !found || !matches!(label.as_str(), "$table.{" | "$dataset.{" | "$global.{")
                    {
                        return Err(error(
                            "syntax",
                            "Use $table.{Name}, $dataset.{Name}, or $global.{Name}.",
                            offset,
                        ));
                    }
                } else {
                    label.push('{');
                }
                let mut closed = false;
                while let Some((_, x)) = chars.next() {
                    label.push(x);
                    if x == '\\' {
                        let Some((_, escaped)) = chars.next() else {
                            break;
                        };
                        if !matches!(escaped, '\\' | '{' | '}') {
                            return Err(error(
                                "syntax",
                                "Escape only braces or backslashes in references.",
                                offset,
                            ));
                        }
                        label.push(escaped);
                    } else if x == '}' {
                        closed = true;
                        break;
                    } else if x == '{' {
                        return Err(error("syntax", "Escape braces inside field names.", offset));
                    }
                }
                if !closed {
                    return Err(error("syntax", "Unclosed reference.", offset));
                }
                Token::Ref(label)
            }
            '0'..='9' => {
                let mut value = c.to_string();
                while chars
                    .peek()
                    .is_some_and(|(_, x)| x.is_ascii_digit() || *x == '.')
                {
                    value.push(chars.next().unwrap().1);
                }
                if !number::literal(&value) {
                    return Err(error(
                        "number",
                        "Use a decimal with up to 20 integer and 18 fractional digits.",
                        offset,
                    ));
                }
                Token::Number(value)
            }
            x if x.is_ascii_alphabetic() => {
                let mut word = x.to_string();
                while chars.peek().is_some_and(|(_, x)| x.is_ascii_alphabetic()) {
                    word.push(chars.next().unwrap().1);
                }
                if word.eq_ignore_ascii_case("ROUND") {
                    Token::Round
                } else {
                    Token::Call(
                        Function::parse(&word)
                            .ok_or_else(|| error("function", "Unknown function.", offset))?,
                    )
                }
            }
            _ => return Err(error("syntax", "Unexpected character.", offset)),
        };
        tokens.push((token, offset));
        if tokens.len() > 512 {
            return Err(error("limit", "Expression is too complex.", offset));
        }
    }
    tokens.push((Token::End, source.len()));
    let mut p = Parser {
        tokens,
        pos: 0,
        nodes: 0,
        symbols,
    };
    let expr = p.expression(0, 0)?;
    fn depth(e: &Expr) -> usize {
        match e {
            Expr::Call { args, .. } => 1 + args.iter().map(depth).max().unwrap_or(0),
            Expr::Binary { left, right, .. } => 1 + depth(left).max(depth(right)),
            Expr::Negate { value } | Expr::Round { value, .. } => 1 + depth(value),
            _ => 1,
        }
    }
    if depth(&expr) > 32 {
        return Err(error("limit", "Expression is too deeply nested.", 0));
    }
    if !matches!(p.peek(), Token::End) {
        return Err(p.err("syntax", "Unexpected trailing input."));
    }
    Ok(expr)
}
impl Parser<'_> {
    fn peek(&self) -> &Token {
        &self.tokens[self.pos].0
    }
    fn err(&self, code: &'static str, message: &'static str) -> CompileError {
        error(code, message, self.tokens[self.pos].1)
    }
    fn take(&mut self) -> Token {
        let t = self.peek().clone();
        if !matches!(t, Token::End) {
            self.pos += 1;
        }
        t
    }
    fn expect(&mut self, t: Token) -> Result<(), CompileError> {
        if std::mem::discriminant(self.peek()) != std::mem::discriminant(&t) {
            return Err(self.err("syntax", "Missing parenthesis or comma."));
        }
        self.take();
        Ok(())
    }
    fn expression(&mut self, min: u8, depth: usize) -> Result<Expr, CompileError> {
        self.nodes += 1;
        if depth > 32 || self.nodes > 256 {
            return Err(self.err("limit", "Expression is too complex."));
        }
        let mut left = match self.take() {
            Token::Number(value) => Expr::Literal { value },
            Token::Ref(label) => {
                let symbol = self
                    .symbols
                    .iter()
                    .find(|s| s.label == label)
                    .ok_or_else(|| self.err("reference", "Unknown or unavailable reference."))?;
                if !symbol.decimal {
                    return Err(self.err("type", "Arithmetic formulas require decimal inputs."));
                }
                Expr::Reference {
                    reference: symbol.reference,
                }
            }
            Token::Minus => Expr::Negate {
                value: Box::new(self.expression(3, depth + 1)?),
            },
            Token::Plus => self.expression(3, depth + 1)?,
            Token::Left => {
                let expr = self.expression(0, depth + 1)?;
                self.expect(Token::Right)?;
                expr
            }
            Token::Call(function) => {
                self.expect(Token::Left)?;
                let mut args = Vec::new();
                if !matches!(self.peek(), Token::Right) {
                    loop {
                        args.push(self.expression(0, depth + 1)?);
                        if !matches!(self.peek(), Token::Comma) {
                            break;
                        }
                        self.take();
                    }
                }
                function
                    .arity(args.len())
                    .map_err(|msg| self.err("arity", msg))?;
                self.expect(Token::Right)?;
                Expr::Call { function, args }
            }
            Token::Round => {
                self.expect(Token::Left)?;
                let value = self.expression(0, depth + 1)?;
                self.expect(Token::Comma)?;
                let negative = matches!(self.peek(), Token::Minus);
                if negative {
                    self.take();
                }
                let Token::Number(n) = self.take() else {
                    return Err(self.err(
                        "round",
                        "ROUND places must be an integer literal from -18 to 18.",
                    ));
                };
                let places = n.parse::<i32>().map_err(|_| {
                    self.err(
                        "round",
                        "ROUND places must be an integer literal from -18 to 18.",
                    )
                })? * if negative { -1 } else { 1 };
                if !(-18..=18).contains(&places) {
                    return Err(self.err("round", "ROUND places must be from -18 to 18."));
                }
                self.expect(Token::Right)?;
                Expr::Round {
                    value: Box::new(value),
                    places,
                }
            }
            _ => {
                return Err(self.err(
                    "syntax",
                    "Expected a number, reference or parenthesized expression.",
                ));
            }
        };
        loop {
            let (op, precedence) = match self.peek() {
                Token::Compare(op) => (*op, 0),
                Token::Plus => (Operator::Add, 1),
                Token::Minus => (Operator::Subtract, 1),
                Token::Star => (Operator::Multiply, 2),
                Token::Slash => (Operator::Divide, 2),
                _ => break,
            };
            if precedence < min {
                break;
            }
            self.take();
            let right = self.expression(precedence + 1, depth + 1)?;
            left = Expr::Binary {
                op,
                left: Box::new(left),
                right: Box::new(right),
            };
        }
        Ok(left)
    }
}
