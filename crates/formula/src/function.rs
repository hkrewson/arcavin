use crate::*;
use num_rational::BigRational;
use num_traits::{One, Signed, Zero};

#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
#[serde(rename_all = "UPPERCASE")]
pub enum Function {
    Abs,
    Floor,
    Ceil,
    Min,
    Max,
    Sum,
    Average,
    Count,
    If,
    Coalesce,
    IsBlank,
    Mod,
}

impl Function {
    pub(crate) fn parse(word: &str) -> Option<Self> {
        Some(match word.to_ascii_uppercase().as_str() {
            "ABS" => Self::Abs,
            "FLOOR" => Self::Floor,
            "CEIL" => Self::Ceil,
            "MIN" => Self::Min,
            "MAX" => Self::Max,
            "SUM" => Self::Sum,
            "AVERAGE" => Self::Average,
            "COUNT" => Self::Count,
            "IF" => Self::If,
            "COALESCE" => Self::Coalesce,
            "ISBLANK" => Self::IsBlank,
            "MOD" => Self::Mod,
            _ => return None,
        })
    }
    pub(crate) fn name(self) -> String {
        format!("{self:?}").to_ascii_uppercase()
    }
    pub(crate) fn arity(self, len: usize) -> Result<(), &'static str> {
        match self {
            Self::If if len != 3 => Err("IF requires a condition, a true value and a false value."),
            Self::Mod if len != 2 => Err("MOD requires two arguments."),
            Self::Abs | Self::Floor | Self::Ceil | Self::IsBlank if len != 1 => {
                Err("This function requires one argument.")
            }
            _ if !(1..=64).contains(&len) => Err("Use between 1 and 64 arguments."),
            _ => Ok(()),
        }
    }
    pub(crate) fn evaluate(
        self,
        args: &[Expr],
        resolve: &impl Fn(Reference) -> Result<Option<String>, EvalError>,
        observe: &impl Fn(&Expr, &crate::number::Outcome),
    ) -> Result<Option<BigRational>, EvalError> {
        self.arity(args.len())
            .map_err(|_| EvalError::InvalidValue)?;
        let mut values = args.iter().map(|e| e.number(resolve, observe));
        match self {
            Self::If => {
                let condition = args[0].number(resolve, observe)?;
                args[if condition.is_some_and(|n| !n.is_zero()) {
                    1
                } else {
                    2
                }]
                .number(resolve, observe)
            }
            Self::Coalesce => {
                for v in values {
                    if let Some(n) = v? {
                        return Ok(Some(n));
                    }
                }
                Ok(None)
            }
            Self::IsBlank => Ok(Some(if args[0].number(resolve, observe)?.is_none() {
                BigRational::one()
            } else {
                BigRational::zero()
            })),
            Self::Abs => Ok(args[0].number(resolve, observe)?.map(|n| n.abs())),
            Self::Floor => Ok(args[0].number(resolve, observe)?.map(|n| n.floor())),
            Self::Ceil => Ok(args[0].number(resolve, observe)?.map(|n| n.ceil())),
            Self::Mod => match (
                args[0].number(resolve, observe)?,
                args[1].number(resolve, observe)?,
            ) {
                (Some(_), Some(b)) if b.is_zero() => Err(EvalError::DivisionByZero),
                (Some(a), Some(b)) => Ok(Some(a % b)),
                _ => Ok(None),
            },
            Self::Min | Self::Max | Self::Sum | Self::Average | Self::Count => {
                let mut result: Option<BigRational> = None;
                let mut count = 0;
                for value in &mut values {
                    let Some(n) = value? else { continue };
                    count += 1;
                    if matches!(self, Self::Count) {
                        continue;
                    }
                    result = Some(crate::number::bounded(match (self, result) {
                        (_, None) => n,
                        (Self::Min, Some(v)) => v.min(n),
                        (Self::Max, Some(v)) => v.max(n),
                        (_, Some(v)) => v + n,
                    })?);
                }
                let count = BigRational::from_integer(count.into());
                Ok(match self {
                    Self::Count => Some(count),
                    Self::Average => result.map(|n| n / count),
                    _ => result,
                })
            }
        }
    }
}
