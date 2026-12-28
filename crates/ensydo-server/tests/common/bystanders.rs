//! People who have nothing to do with what a test does. They're in its database with lists, groups,
//! invitations, keys and agents of their own, and when the test is over every row of theirs must
//! be as it was, and no response may show any of it: a query that forgets whose rows it's about
//! changes or shows other people's data, and the people in the test itself don't notice.

use std::collections::BTreeSet;

/// The rows of the bystanders, in every table they're in (bystanders.sql says which they aren't).
pub struct Bystanders {
    db: tokio_postgres::Client,
    before: BTreeSet<String>,
}

impl Bystanders {
    /// Puts them into the (migrated) database at `url`.
    pub async fn move_in(url: &str) -> Self {
        let (db, conn) = tokio_postgres::connect(url, tokio_postgres::NoTls)
            .await
            .unwrap();
        tokio::spawn(conn);
        // One transaction: a list has its owner by the end of it.
        let seed = include_str!("bystanders.sql");
        db.batch_execute(&format!("begin; {seed} commit;"))
            .await
            .unwrap();
        let before = rows(&db).await;
        Self { db, before }
    }

    /// Nothing of theirs was changed, deleted or added to.
    pub async fn are_untouched(self) {
        let after = rows(&self.db).await;
        let gone: Vec<_> = self.before.difference(&after).collect();
        let new: Vec<_> = after.difference(&self.before).collect();
        assert!(
            gone.is_empty() && new.is_empty(),
            "the test changed data of people who have nothing to do with it\nwas: {gone:#?}\nis: {new:#?}"
        );
    }
}

/// A response to anyone in the test mentions none of them and none of their text. (Sealed bytes
/// alone, which are answered encoded, aren't noticed.)
pub fn stay_unseen(path: &str, body: &str) {
    assert!(
        !body.contains("b0b0b0b0"),
        "{path} shows data of people who have nothing to do with it: {body}"
    );
}

async fn rows(db: &tokio_postgres::Client) -> BTreeSet<String> {
    let one = "select string_agg(format(
                 'select %L || '' '' || t::text from %I t where t::text like ''%%b0b0b0b0%%''',
                 tablename, tablename), ' union all ')
               from pg_tables where schemaname = 'public'";
    let all: String = db.query_one(one, &[]).await.unwrap().get(0);
    let rows = db.query(&all, &[]).await.unwrap();
    rows.iter().map(|r| r.get(0)).collect()
}
