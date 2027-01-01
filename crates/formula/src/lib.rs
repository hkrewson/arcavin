//! Portable, side-effect-free formula language. No SQL, HTTP, clocks or JavaScript runtime.
mod function;
pub use function::Function;
mod number;
// Use the workspace integer version for exact ratios.
type BigRational = num_rational::Ratio<num_bigint::BigInt>;
pub use number::DecimalStats;
mod parser;
pub use parser::compile;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use uuid::Uuid;

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ReferenceKind {
    Field,
    Variable,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
pub struct Reference {
    pub kind: ReferenceKind,
    pub id: Uuid,
}
#[derive(Clone, Debug)]
pub struct Symbol {
    pub reference: Reference,
    pub label: String,
    pub decimal: bool,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(tag = "node", rename_all = "snake_case")]
pub enum Expr {
    Call {
        function: Function,
        args: Vec<Expr>,
    },
    Literal {
        value: String,
    },
    Reference {
        reference: Reference,
    },
    Negate {
        value: Box<Expr>,
    },
    Binary {
        op: Operator,
        left: Box<Expr>,
        right: Box<Expr>,
    },
    Round {
        value: Box<Expr>,
        places: i32,
    },
}
#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
pub enum Operator {
    Add,
    Subtract,
    Multiply,
    Divide,
    Equal,
    NotEqual,
    Less,
    LessEqual,
    Greater,
    GreaterEqual,
}
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CompileError {
    pub code: &'static str,
    pub message: &'static str,
    pub offset: usize,
}
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum EvalError {
    DivisionByZero,
    Overflow,
    InvalidValue,
    MissingReference,
    DependencyError,
}
impl EvalError {
    pub fn code(&self) -> &'static str {
        match self {
            Self::DivisionByZero => "division_by_zero",
            Self::Overflow => "numeric_overflow",
            Self::InvalidValue => "invalid_value",
            Self::MissingReference => "missing_reference",
            Self::DependencyError => "dependency_error",
        }
    }
}
impl Expr {
    pub fn language_version(&self) -> i32 {
        match self {
            Self::Call { .. } => 2,
            Self::Binary { op, left, right } => match op {
                Operator::Add | Operator::Subtract | Operator::Multiply | Operator::Divide => {
                    left.language_version().max(right.language_version())
                }
                _ => 2,
            },
            Self::Negate { value } | Self::Round { value, .. } => value.language_version(),
            _ => 1,
        }
    }
    pub fn dependencies(&self) -> BTreeSet<Reference> {
        let mut out = BTreeSet::new();
        self.visit(&mut out);
        out
    }
    fn visit(&self, out: &mut BTreeSet<Reference>) {
        match self {
            Self::Call { args, .. } => args.iter().for_each(|a| a.visit(out)),
            Self::Reference { reference } => {
                out.insert(*reference);
            }
            Self::Negate { value } | Self::Round { value, .. } => value.visit(out),
            Self::Binary { left, right, .. } => {
                left.visit(out);
                right.visit(out);
            }
            _ => {}
        }
    }
    pub fn render(&self, symbols: &[Symbol]) -> Result<String, EvalError> {
        Ok(match self {
            Self::Call { function, args } => format!(
                "{}({})",
                function.name(),
                args.iter()
                    .map(|a| a.render(symbols))
                    .collect::<Result<Vec<_>, _>>()?
                    .join(", ")
            ),
            Self::Literal { value } => value.clone(),
            Self::Reference { reference } => symbols
                .iter()
                .find(|s| s.reference == *reference)
                .ok_or(EvalError::MissingReference)?
                .label
                .clone(),
            Self::Negate { value } => format!("(-{})", value.render(symbols)?),
            Self::Round { value, places } => format!("ROUND({}, {places})", value.render(symbols)?),
            Self::Binary { op, left, right } => format!(
                "({} {} {})",
                left.render(symbols)?,
                match op {
                    Operator::Add => "+",
                    Operator::Subtract => "-",
                    Operator::Multiply => "*",
                    Operator::Divide => "/",
                    Operator::Equal => "=",
                    Operator::NotEqual => "!=",
                    Operator::Less => "<",
                    Operator::LessEqual => "<=",
                    Operator::Greater => ">",
                    Operator::GreaterEqual => ">=",
                },
                right.render(symbols)?
            ),
        })
    }
    /// Observe completed nodes only. Lazy branches stay unevaluated.
    pub fn trace(
        &self,
        resolve: &impl Fn(Reference) -> Result<Option<String>, EvalError>,
        mut visit: impl FnMut(&Expr, Result<Option<String>, EvalError>),
    ) -> Result<Option<String>, EvalError> {
        let visit = std::cell::RefCell::new(&mut visit);
        self.number(resolve, &|node, result| {
            visit.borrow_mut()(
                node,
                result
                    .as_ref()
                    .map(|n| n.as_ref().map(number::exact))
                    .map_err(Clone::clone),
            );
        })
        .and_then(|n| n.map(number::format).transpose())
    }

    pub fn evaluate(
        &self,
        resolve: &impl Fn(Reference) -> Result<Option<String>, EvalError>,
    ) -> Result<Option<String>, EvalError> {
        self.number(resolve, &|_, _| {})
            .and_then(|n| n.map(number::format).transpose())
    }
}
pub fn reference_label(scope: Option<&str>, name: &str) -> String {
    let name = name
        .replace('\\', "\\\\")
        .replace('{', "\\{")
        .replace('}', "\\}");
    format!(
        "{}{{{name}}}",
        scope.map_or(String::new(), |s| format!("${s}."))
    )
}
/// A stable topological order, or a cycle. Edges may point to ordinary (non-formula) fields.
pub fn order(graph: &BTreeMap<Uuid, BTreeSet<Uuid>>) -> Result<Vec<Uuid>, &'static str> {
    fn visit(
        id: Uuid,
        graph: &BTreeMap<Uuid, BTreeSet<Uuid>>,
        visiting: &mut BTreeSet<Uuid>,
        done: &mut BTreeSet<Uuid>,
        out: &mut Vec<Uuid>,
    ) -> Result<(), &'static str> {
        if done.contains(&id) {
            return Ok(());
        }
        if !visiting.insert(id) {
            return Err("cycle");
        }
        if let Some(deps) = graph.get(&id) {
            for dep in deps {
                if graph.contains_key(dep) {
                    visit(*dep, graph, visiting, done, out)?;
                }
            }
        }
        visiting.remove(&id);
        done.insert(id);
        out.push(id);
        Ok(())
    }
    let mut out = vec![];
    let mut visiting = BTreeSet::new();
    let mut done = BTreeSet::new();
    for id in graph.keys() {
        visit(*id, graph, &mut visiting, &mut done, &mut out)?;
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn eval(source: &str) -> Result<Option<String>, EvalError> {
        compile(source, &[])
            .unwrap()
            .evaluate(&|_| Err(EvalError::MissingReference))
    }
    #[test]
    fn trace_preserves_fractions_and_skips_unused_branches() {
        let expr = compile("IF(1, (1 / 3) * 3, 1 / 0)", &[]).unwrap();
        let mut steps = vec![];
        let result = expr.trace(&|_| unreachable!(), |_, value| {
            steps.push(value.unwrap().unwrap())
        });
        assert_eq!(result, Ok(Some("1".into())));
        assert_eq!(steps, ["1", "1", "3", "1/3", "3", "1", "1"]);
        let expr = compile("COALESCE(1 / 3, 1 / 0)", &[]).unwrap();
        assert_eq!(
            expr.trace(&|_| unreachable!(), |_, v| assert!(v.is_ok())),
            Ok(Some("0.333333333333333333".into()))
        );
    }
    #[test]
    fn exact_arithmetic_and_precedence() {
        for (s, v) in [
            ("0.1 + 0.2", "0.3"),
            (
                "9007199254740993.123456789012345678 + 0.000000000000000001",
                "9007199254740993.123456789012345679",
            ),
            ("1 / 3 * 3", "1"),
            ("2 + 3 * 4", "14"),
            ("-(2 + 3)", "-5"),
            ("1 / 3", "0.333333333333333333"),
        ] {
            assert_eq!(eval(s), Ok(Some(v.into())));
        }
    }
    #[test]
    fn explicit_rounding_and_errors() {
        for (s, v) in [
            ("ROUND(1.005, 2)", "1.01"),
            ("ROUND(-1.005, 2)", "-1.01"),
            ("ROUND(150, -2)", "200"),
        ] {
            assert_eq!(eval(s), Ok(Some(v.into())));
        }
        assert_eq!(eval("1/0"), Err(EvalError::DivisionByZero));
        assert_eq!(eval("99999999999999999999 * 2"), Err(EvalError::Overflow));
    }
    #[test]
    fn references_survive_rename_and_nulls() {
        let reference = Reference {
            kind: ReferenceKind::Field,
            id: Uuid::new_v4(),
        };
        let mut symbols = vec![Symbol {
            reference,
            label: reference_label(None, "A {cost}\\"),
            decimal: true,
        }];
        let expr = compile(&format!("{} + 1", symbols[0].label), &symbols).unwrap();
        symbols[0].label = reference_label(None, "Renamed");
        assert_eq!(expr.render(&symbols).unwrap(), "({Renamed} + 1)");
        assert_eq!(expr.evaluate(&|_| Ok(None)), Ok(None));
        assert_eq!(
            expr.evaluate(&|_| Err(EvalError::DependencyError)),
            Err(EvalError::DependencyError)
        );
    }
    #[test]
    fn rejects_unknown_types_syntax_and_limits() {
        for s in [
            "",
            "NOW()",
            "ROUND(1,19)",
            "ROUND(1,1.2)",
            "1e3",
            "1 2",
            "{Missing}",
            "$secret.{X}",
            "(()",
            "1+",
            "ROUND(1)",
        ] {
            assert!(compile(s, &[]).is_err(), "{s}");
        }
        assert!(compile(&"(".repeat(100), &[]).is_err());
        let symbol = Symbol {
            reference: Reference {
                kind: ReferenceKind::Variable,
                id: Uuid::new_v4(),
            },
            label: "$global.{Text}".into(),
            decimal: false,
        };
        assert_eq!(
            compile("$global.{Text}", &[symbol]).unwrap_err().code,
            "type"
        );
    }
    #[test]
    fn detects_transitive_cycles() {
        let a = Uuid::new_v4();
        let b = Uuid::new_v4();
        assert!(
            order(&BTreeMap::from([
                (a, BTreeSet::from([b])),
                (b, BTreeSet::from([a]))
            ]))
            .is_err()
        );
        assert_eq!(
            order(&BTreeMap::from([
                (a, BTreeSet::from([b])),
                (b, BTreeSet::new())
            ]))
            .unwrap(),
            vec![b, a]
        );
    }

    #[test]
    fn function_calls_and_comparisons() {
        for (s, v) in [
            ("IF(2+3*4 >= 14, 7, 1/0)", "7"),
            ("if(0,1/0,ABS(-8))", "8"),
            ("SUM(0.1,0.2,1/3,2/3)", "1.3"),
            ("AVERAGE(1, 2, 3)", "2"),
            ("MIN(-3,MAX(4,7))", "-3"),
            ("FLOOR(-1.1)+CEIL(2.1)", "1"),
            ("MOD(-7,3)", "-1"),
            ("COALESCE(0,1/0)", "0"),
            ("COUNT(0,1,2)", "3"),
            ("1=1", "1"),
            ("2!=2", "0"),
            ("2<1", "0"),
            ("3>2", "1"),
            ("3<=3", "1"),
        ] {
            let expr = compile(s, &[]).unwrap();
            assert_eq!(expr.language_version(), 2);
            assert_eq!(eval(&expr.render(&[]).unwrap()), Ok(Some(v.into())), "{s}");
        }
        assert_eq!(eval("MOD(1,0)"), Err(EvalError::DivisionByZero));
        for s in [
            "IF(1,2)",
            "MAX()",
            "ABS(1,2)",
            "SUM(1,)",
            "MOD(1)",
            "ISBLANK()",
            "1!2",
        ] {
            assert!(compile(s, &[]).is_err(), "{s}");
        }
        assert!(compile(&format!("SUM({}0)", "1,".repeat(64)), &[]).is_err());
    }

    #[test]
    fn missing_values_and_lazy_inputs() {
        let sym = Symbol {
            reference: Reference {
                kind: ReferenceKind::Field,
                id: Uuid::new_v4(),
            },
            label: "{X}".into(),
            decimal: true,
        };
        for (s, v) in [
            ("if(0,{X},7)", Some("7")),
            ("IF({X},1,2)", Some("2")),
            ("ISBLANK({X})", Some("1")),
            ("COALESCE({X},5)", Some("5")),
            ("COUNT({X})", Some("0")),
            ("AVERAGE({X},2)", Some("2")),
            ("SUM({X})", None),
            ("{X}=1", None),
        ] {
            let expr = compile(s, std::slice::from_ref(&sym)).unwrap();
            assert!(expr.dependencies().contains(&sym.reference));
            assert_eq!(expr.evaluate(&|_| Ok(None)).unwrap().as_deref(), v);
        }
    }
}
