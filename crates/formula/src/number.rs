use crate::*;
use num_bigint::BigInt;
use num_rational::BigRational;
use num_traits::{One, Signed, Zero};

fn parse(s: &str) -> Result<BigRational, EvalError> {
    let body = s.strip_prefix('-').unwrap_or(s);
    let mut parts = body.split('.');
    let whole = parts.next().unwrap_or("");
    let frac = parts.next().unwrap_or("");
    if s.len() > 100
        || whole.is_empty()
        || !whole.bytes().all(|b| b.is_ascii_digit())
        || !frac.bytes().all(|b| b.is_ascii_digit())
        || parts.next().is_some()
        || whole.trim_start_matches('0').len() > 20
        || frac.trim_end_matches('0').len() > 18
    {
        return Err(EvalError::InvalidValue);
    }
    let n = format!(
        "{}{}{}",
        if s.starts_with('-') { "-" } else { "" },
        whole,
        frac
    )
    .parse::<BigInt>()
    .map_err(|_| EvalError::InvalidValue)?;
    Ok(BigRational::new(n, BigInt::from(10).pow(frac.len() as u32)))
}
pub(crate) fn literal(s: &str) -> bool {
    !s.ends_with('.') && parse(s).is_ok()
}
fn round(value: BigRational, places: i32) -> BigRational {
    let factor = BigInt::from(10).pow(places.unsigned_abs());
    let scaled = if places >= 0 {
        value * BigRational::from_integer(factor.clone())
    } else {
        value / BigRational::from_integer(factor.clone())
    };
    let q = scaled.numer() / scaled.denom();
    let remainder = scaled.numer() % scaled.denom();
    let q = if remainder.abs() * 2 >= *scaled.denom() {
        q + if scaled.is_negative() {
            -BigInt::one()
        } else {
            BigInt::one()
        }
    } else {
        q
    };
    if places >= 0 {
        BigRational::new(q, factor)
    } else {
        BigRational::from_integer(q * factor)
    }
}
pub(crate) fn format(value: BigRational) -> Result<String, EvalError> {
    let value = round(value, 18);
    if value.abs() >= BigRational::from_integer(BigInt::from(10).pow(20)) {
        return Err(EvalError::Overflow);
    }
    let n = (value * BigRational::from_integer(BigInt::from(10).pow(18))).to_integer();
    let digits = n.abs().to_string();
    let digits = format!("{:0>19}", digits);
    let split = digits.len() - 18;
    let frac = digits[split..].trim_end_matches('0');
    Ok(format!(
        "{}{}{}",
        if n.is_negative() { "-" } else { "" },
        &digits[..split],
        if frac.is_empty() {
            String::new()
        } else {
            format!(".{frac}")
        }
    ))
}
pub(crate) type Outcome = Result<Option<BigRational>, EvalError>;

pub(crate) fn exact(value: &BigRational) -> String {
    if let Ok(decimal) = format(value.clone())
        && parse(&decimal).as_ref() == Ok(value)
    {
        return decimal;
    }
    value.to_string()
}
impl Expr {
    pub(crate) fn number(
        &self,
        resolve: &impl Fn(Reference) -> Result<Option<String>, EvalError>,
        observe: &impl Fn(&Expr, &crate::number::Outcome),
    ) -> Result<Option<BigRational>, EvalError> {
        let result = self.compute(resolve, observe);
        observe(self, &result);
        result
    }

    fn compute(
        &self,
        resolve: &impl Fn(Reference) -> Result<Option<String>, EvalError>,
        observe: &impl Fn(&Expr, &crate::number::Outcome),
    ) -> Result<Option<BigRational>, EvalError> {
        let result = match self {
            Self::Call { function, args } => function.evaluate(args, resolve, observe)?,
            Self::Literal { value } => Some(parse(value)?),
            Self::Reference { reference } => resolve(*reference)?.map(|s| parse(&s)).transpose()?,
            Self::Negate { value } => value.number(resolve, observe)?.map(|v| -v),
            Self::Round { value, places } => {
                value.number(resolve, observe)?.map(|v| round(v, *places))
            }
            Self::Binary { op, left, right } => {
                let a = left.number(resolve, observe)?;
                let b = right.number(resolve, observe)?;
                match (a, b) {
                    (Some(a), Some(b)) => Some(match op {
                        Operator::Equal => {
                            if a == b {
                                BigRational::one()
                            } else {
                                BigRational::zero()
                            }
                        }
                        Operator::NotEqual => {
                            if a != b {
                                BigRational::one()
                            } else {
                                BigRational::zero()
                            }
                        }
                        Operator::Less => {
                            if a < b {
                                BigRational::one()
                            } else {
                                BigRational::zero()
                            }
                        }
                        Operator::LessEqual => {
                            if a <= b {
                                BigRational::one()
                            } else {
                                BigRational::zero()
                            }
                        }
                        Operator::Greater => {
                            if a > b {
                                BigRational::one()
                            } else {
                                BigRational::zero()
                            }
                        }
                        Operator::GreaterEqual => {
                            if a >= b {
                                BigRational::one()
                            } else {
                                BigRational::zero()
                            }
                        }
                        Operator::Add => a + b,
                        Operator::Subtract => a - b,
                        Operator::Multiply => a * b,
                        Operator::Divide => {
                            if b.is_zero() {
                                return Err(EvalError::DivisionByZero);
                            }
                            a / b
                        }
                    }),
                    _ => None,
                }
            }
        };
        result.map(bounded).transpose()
    }
}
pub(crate) fn bounded(n: BigRational) -> Result<BigRational, EvalError> {
    if n.numer().bits() > 4096 || n.denom().bits() > 4096 {
        Err(EvalError::Overflow)
    } else {
        Ok(n)
    }
}

/// Streaming exact totals. Round once, using the same rules as a formula.
#[derive(Default)]
pub struct DecimalStats {
    total: BigRational,
    count: i64,
    min: Option<BigRational>,
    max: Option<BigRational>,
}
impl DecimalStats {
    pub fn push(&mut self, input: &str) -> Result<(), EvalError> {
        let n = parse(input)?;
        if self.min.as_ref().is_none_or(|v| n < *v) {
            self.min = Some(n.clone());
        }
        if self.max.as_ref().is_none_or(|v| n > *v) {
            self.max = Some(n.clone());
        }
        self.total += n;
        self.count += 1;
        Ok(())
    }
    pub fn sum(&self) -> Result<Option<String>, EvalError> {
        (self.count > 0)
            .then(|| format(self.total.clone()))
            .transpose()
    }
    pub fn average(&self) -> Result<Option<String>, EvalError> {
        (self.count > 0)
            .then(|| format(&self.total / BigInt::from(self.count)))
            .transpose()
    }
    pub fn min(&self) -> Result<Option<String>, EvalError> {
        self.min.clone().map(format).transpose()
    }
    pub fn max(&self) -> Result<Option<String>, EvalError> {
        self.max.clone().map(format).transpose()
    }
}

#[cfg(test)]
mod stats_tests {
    use super::*;
    #[test]
    fn exact_aggregate_with_cancellation_and_null_empty_set() {
        let mut stats = DecimalStats::default();
        assert_eq!(stats.average().unwrap(), None);
        assert_eq!(stats.sum().unwrap(), None);
        for value in [
            "9007199254740993.123456789012345678",
            "-9007199254740993",
            "0.2",
        ] {
            stats.push(value).unwrap();
        }
        assert_eq!(stats.min().unwrap().as_deref(), Some("-9007199254740993"));
        assert_eq!(
            stats.max().unwrap().as_deref(),
            Some("9007199254740993.123456789012345678")
        );
        assert_eq!(
            stats.sum().unwrap().as_deref(),
            Some("0.323456789012345678")
        );
        assert_eq!(
            stats.average().unwrap().as_deref(),
            Some("0.107818929670781893")
        );
    }
}
